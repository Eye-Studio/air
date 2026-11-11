import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';

// Isolated candidate only. Source contracts and scalar CPU execution are not
// WGSL compilation, rounded vector arithmetic, GPU, image or timing evidence.
const h = await loadRayTransport('direct');
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const source = h.manifest.buildRayPassWGSL(ray, 'atmosphere', {
  maxSpheres:32, worldGeometry:true, globalRelief:true, primaryWater:false, cloudTransport:false,
});
const build = h.window.EngineAtmosphereQueryBudget.build;
const range = h.window.EngineWgslModuleSelector.functionRange;
const legacy = build(source, 1e-4);
const reused = build(source, 1e-4, {reuseQuadrature:true});
const fn = (s, n = 'integrateAtmosphereSegmentBounded') => range(s, n).text;
const loop = '  for (var i = 0; i < 12; i = i + 1) {';
const advance = '    transView = transView * segmentTransmittance;\n  }';
const potential = '      let potential = transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);';

test('omitted/false options retain pinned historical output; zero budget is identity', () => {
  assert.equal(createHash('sha256').update(legacy).digest('hex'),
    '4320d9ba3fd2275c7f4bbf3173b6ad955a642cf84278408d1a4dc36fea93fe36');
  assert.equal(build(source, 1e-4, {reuseQuadrature:false}), legacy);
  assert.equal(build(source, 1e-4, {}), legacy);
  assert.equal(build(source, 0, {reuseQuadrature:true}), source);
  for (const options of [null, [], true, {extra:true}, {reuseQuadrature:undefined},
    {reuseQuadrature:0}, {reuseQuadrature:1}, {reuseQuadrature:'false'}]) {
    assert.throws(() => build(source, 0, options), /boolean/);
  }
  for (const budget of [-1, NaN, Infinity, '0', 1.1e-4])
    assert.throws(() => build(source, budget, {reuseQuadrature:true}));
  assert.throws(() => build(reused, 1e-4, {reuseQuadrature:true}), /already applied/);
});

test('preparation preserves every ordered optics expression; consumption preserves ledger and terrain order', () => {
  const before = fn(legacy), after = fn(reused);
  const beforeOptics = before.slice(before.indexOf(loop), before.indexOf(potential) + potential.length);
  const afterOptics = after.slice(after.indexOf(loop), after.indexOf(potential) + potential.length);
  assert.equal(afterOptics, beforeOptics);
  assert.equal(after.split(advance).length, 2, 'one extinction update in the twelve-step preparation');
  assert.match(after, /if \(odSun >= 0.0\) \{[\s\S]+contributionEligible\[i\] = true;/);
  assert.match(after, /var potentialContributions: array<vec3f, 12>;/);
  assert.match(after, /var contributionEligible: array<bool, 12>;/);
  const ledger = before.slice(before.indexOf(potential) + potential.length, before.indexOf(advance));
  assert.ok(after.includes('      let potential = potentialContributions[i];' + ledger));
  assert.ok(after.indexOf(advance) < after.indexOf('var remainingBudget'));
  assert.ok(after.indexOf('var remainingBudget') < after.lastIndexOf(loop));
  assert.equal(after.slice(after.lastIndexOf(loop)).includes('opticalDepthToSun'), false);
  assert.equal(after.slice(after.lastIndexOf(loop)).includes('atmosphereDensity'), false);
  assert.equal(after.slice(after.lastIndexOf(loop)).includes('exp('), false);
  assert.equal(after.slice(after.lastIndexOf('  return ')), before.slice(before.lastIndexOf('  return ')));
  assert.equal(after.slice(0, after.indexOf('  var scatter')), before.slice(0, before.indexOf('  var scatter')));
  assert.match(after, /if \(traceBody\) \{\n    unoccludedUpper = integrateAtmosphereSegmentUnoccluded\(rd, maxDist, false\).scatter;\n  \}/);
  assert.deepEqual(reused.match(/@(?:group|binding)\([^)]*\)/g), legacy.match(/@(?:group|binding)\([^)]*\)/g));
  for (const name of ['applyProEffectsAtmos', 'opticalDepthToSun', 'integrateAtmosphereSegment',
    'integrateAtmosphereToResolvedSurface', 'opticalDepthToSunUnoccluded', 'integrateAtmosphereSegmentUnoccluded'])
    assert.equal(fn(reused, name), fn(legacy, name), name);
  for (const [a,b] of [[loop, loop.replace('12','11')], [advance, advance.replace('*','+')],
    ['pathStart + path * fi', 'pathStart + path * (fi + 0.1)']])
    assert.throws(() => build(source.replace(a,b), 1e-4, {reuseQuadrature:true}), /drift/);
});

test('scalar vec4 historical source also retains its original return and early exits', () => {
  const scalar = h.ray.createRayAtmosphereWGSL() + '\nfn applyProEffectsAtmos() {\n'
    + 'atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);\n}';
  const result = fn(build(scalar, 1e-4, {reuseQuadrature:true}));
  assert.match(result, /return vec4f\(scatter, alpha\);/);
  assert.match(result, /let alpha = 1.0 - clamp\(dot\(transView,/);
  assert.equal((result.match(/return vec4f\(0.0\);/g) || []).length, 3);
});

// Execute the generated control flow component-wise with scalar math. This
// specifically detects ordering, eligibility and stale-lane regressions, not
// floating-point equivalence of a driver-compiled vec3 implementation.
function cpu(code, options = {}) {
  const queries = [], optical = [], densities = [];
  const scope = {
    u:{atmosphereParams:{z:options.disabled ? 0 : 1,w:1}, atmosphereColor:{x:1}, sunDirIntensity:{xyz:1,w:options.sun ?? 1}},
    uCamPos:() => 0, uBodyCenter:() => -1, uGravityBodyRadius:() => 100,
    BODY_ATMOSPHERE_THICKNESS:10, BODY_ATMOSPHERE_SCALE_HEIGHT:8, SURFACE_RAY_BIAS:0.01,
    normalize:x => x, intersectGravityBodyShellRange:() => ({x:0,y:options.empty ? -1 : 120}),
    atmosphereDensity:p => { densities.push(p); return options.density ?? (0.1 + p / 100); },
    opticalDepthToSunUnoccluded:p => { optical.push(p); return options.od ? options.od[Math.floor(p/10)] : p; },
    intersectGravityBody:p => {
      queries.push(p);
      if (p === 0.01 && options.bodyHit !== undefined) return options.bodyHit;
      return Math.floor(p/10) % 3 === 0 ? 1 : -1;
    },
    solarIrradiance:x => Math.max(x,0) * 0.188495559,
    vec3f:x => x, vec3u:x => Math.trunc(x), all:x => x, f32:x => x,
    max:Math.max, min:Math.min, exp:Math.exp, pow:Math.pow, ceil:Math.ceil, floor:Math.floor,
    clamp:(x,a,b) => Math.min(Math.max(x,a),b), dot:(x,y) => x*y,
    AtmosphereTransport:(scatter,transmission) => ({scatter,transmission}),
  };
  function js(name) {
    const text = fn(code,name);
    return text.slice(text.indexOf('{'))
      .replace('var potentialContributions: array<vec3f, 12>;', 'var potentialContributions = Array(12).fill(0);')
      .replace('var contributionEligible: array<bool, 12>;', 'var contributionEligible = Array(12).fill(false);')
      .replace(/\b(\d+)u\b/g, '$1')
      .replace('var remainingBudget =', 'reserveUpper = unoccludedUpper; var remainingBudget =')
      .replace(/\blet\b/g, 'const');
  }
  vm.createContext(scope);
  if (code.includes('fn integrateAtmosphereSegmentUnoccluded(')) {
    vm.runInContext('function integrateAtmosphereSegmentUnoccluded(rd,maxDist,traceBody)'
      + js('integrateAtmosphereSegmentUnoccluded'), scope);
  }
  scope.errorBudget = options.errorBudget ?? 1e-4;
  scope.traceBody = options.traceBody ?? false;
  scope.reserveUpper = undefined;
  vm.runInContext('result = (function(rd,maxDist,traceBody,errorBudget)'
    + js('integrateAtmosphereSegmentBounded') + ')(1,120,traceBody,errorBudget);', scope);
  return {result:{...scope.result}, reserveUpper:scope.reserveUpper, queries, optical, densities};
}

test('generated CPU control flow preserves results and query order while evaluating optics once', () => {
  const od = Array.from({length:12}, (_,i) => i % 4 === 0 ? -1 : i % 4 === 1 ? NaN : i*2);
  for (const options of [{}, {sun:0}, {sun:-1}, {od}, {density:-1}, {density:NaN},
    {errorBudget:1e-6}, {errorBudget:0},
    {errorBudget:-1}, {errorBudget:1e-3}, {errorBudget:NaN}, {errorBudget:Infinity},
    {disabled:true}, {empty:true}]) {
    const a = cpu(legacy, options), b = cpu(reused, options);
    assert.deepEqual(b.result, a.result);
    assert.equal(b.reserveUpper, a.reserveUpper);
    assert.deepEqual(b.queries, a.queries);
    if (!options.disabled && !options.empty) {
      assert.equal(b.densities.length, 12);
      assert.equal(a.densities.length, 24);
      assert.equal(b.optical.length, (options.sun ?? 1) > 0 ? 12 : 0);
      assert.deepEqual(a.optical, [...b.optical, ...b.optical]);
    } else {
      assert.equal(b.densities.length, 0);
      assert.equal(b.queries.length, 0);
    }
  }
  assert.ok(cpu(reused).queries.length > 0 && cpu(reused).queries.length < 12,
    'positive budget exercises both admission and terrain queries');
  assert.equal(cpu(reused, {errorBudget:0}).queries.length, 12, 'zero budget actually queries terrain');
  assert.equal(cpu(reused, {od, errorBudget:0}).queries.length, 6, 'negative/NaN odSun stay ineligible');
});

test('traceBody true retains the unclipped reserve while cached transport uses the shortened path', () => {
  for (const bodyHit of [30, 60, 119]) for (const sun of [0, 1]) for (const errorBudget of [0, 1e-4]) {
    const options = {traceBody:true, bodyHit, sun, errorBudget};
    const a = cpu(legacy, options), b = cpu(reused, options);
    assert.deepEqual(b.result, a.result);
    assert.equal(b.reserveUpper, a.reserveUpper);
    assert.deepEqual(b.queries, a.queries);
    assert.equal(b.queries[0], 0.01, 'body clipping query is exercised');
    assert.equal(b.densities.length, 24);
    assert.deepEqual(b.densities.slice(0,12), a.densities.slice(12));
    assert.deepEqual(b.densities.slice(12), a.densities.slice(0,12));
    assert.ok(b.densities.slice(0,12).every(p => p < bodyHit));
    assert.ok(b.densities.slice(12).some(p => p > bodyHit) || bodyHit === 119);
  }
  const options = {traceBody:true, bodyHit:30};
  const mutant = reused.replace(
    '    unoccludedUpper = integrateAtmosphereSegmentUnoccluded(rd, maxDist, false).scatter;',
    '    // Missing historical reserve fallback.');
  assert.notEqual(mutant, reused);
  assert.notEqual(cpu(mutant, options).reserveUpper, cpu(legacy, options).reserveUpper,
    'negative control reproduces the shortened-reserve semantic gap');
});
