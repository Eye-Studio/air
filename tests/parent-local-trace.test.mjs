import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { buildParentLocalTrace as build } from '../shaders/webgpu/parent-local-trace.mjs';
import { buildActorPlateauTrace } from '../shaders/webgpu/actor-plateau-trace.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const read = n => evidence.blob(evidence.archive.cases.attribution.files['probe/' + n]);
const canonical = read('budget-candidate-atmosphere.wgsl').toString();
const field = read('global-relief.bin');
const selectorSource = readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8');
const window = {}; vm.runInNewContext(selectorSource, { window });
const range = window.EngineWgslModuleSelector.functionRange;
const { ray } = await loadRayTransport('direct');
const call = '      let localParent = parentLocalTrace(pos, rd, tangentSpeed, distance, ll);\n'
  + '      if (localParent.w == 1.0) { return localParent; }\n';

test('generic and actual pinned parent-v1 source restore exactly; actor composition authenticates first', () => {
  for (const source of [ray.createGlobalReliefWGSL(), canonical]) {
    for (const actorPlateau of [false, true]) {
      const result = build(source, range, { actorPlateau });
      const trace = range(result, 'globalReliefTraceSample');
      const begin = result.indexOf('struct ParentLocalBounds');
      const restored = (result.slice(0, begin) + result.slice(trace.start)).replace(call, '');
      assert.equal(restored, actorPlateau ? buildActorPlateauTrace(source, range) : source);
      for (const name of ['globalReliefField', 'intersectGlobalReliefDistance', 'globalReliefPrimaryHeight'])
        assert.equal(range(result, name).text, range(source, name).text);
      assert.ok(trace.text.includes(`    if (distance > 1.0) {\n      let ll = globalReliefLatLon(globalReliefDirection(pos));\n${call}`));
      assert.ok(trace.text.includes('return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),'));
    }
  }
});

test('pins, canonical-first composition, forged ranges, namespace, receipts and options fail closed', () => {
  for (const name of ['globalReliefHeaderOk', 'globalReliefField', 'globalReliefTraceSample', 'globalReliefPrimaryHeight',
    'globalReliefSampleHeight', 'globalReliefCoarseHeight', 'globalReliefFineCoordinate', 'globalReliefFineWeight',
    'globalReliefDirection', 'globalReliefRadialAltitude', 'globalReliefIntervalProduct', 'intersectGlobalReliefDistance']) {
    const fn = range(canonical, name).text;
    assert.throws(() => build(canonical.replace(fn, fn.replace('{', '{ /* drift */')), range), /policy drift/);
    assert.throws(() => build(canonical + '\n' + fn, range), /range drift/);
  }
  assert.throws(() => build(canonical, () => null), /range drift/);
  assert.throws(() => build(canonical, (s, n) => ({ ...range(s, n), end: range(s, n).end + 1 })), /range drift/);
  assert.throws(() => build(build(canonical, range), range), /Fresh/);
  assert.throws(() => build(buildActorPlateauTrace(canonical, range), range, { actorPlateau: true }), /policy drift/);
  assert.throws(() => build(canonical + '\n// parentLocalTrace', range), /Fresh/);
  assert.throws(() => build(canonical + '\n// pointPairReliefSource:v3-v4-parent1', range), /receipt drift/);
  for (const options of [null, [], { actorPlateau: 1 }, { actorPlateau: 'false' }, { unsupported: true }])
    assert.throws(() => build(canonical, range, options), /options/);
});

test('local path retains full fine blend derivative, support cap, safe-distance and strict directional benefit', () => {
  const result = build(canonical, range);
  const helper = range(result, 'parentLocalTrace').text;
  for (const text of [
    'globalRelief[u32(globalRelief[15])]!=1.0', 'let hasFine=globalRelief[9]!=0.0;',
    'fine=parentLocalGrid(fineFirst,602,i32(globalRelief[9]))',
    'globalReliefIntervalProduct(vec2f(1.0)-weight.yx,coarseRate)',
    'globalReliefIntervalProduct(weight,fineRate)+globalReliefIntervalProduct(contrast,weightRate)',
    'reach=min(pointReach,', 'reach>abs(field)/rate*rdLen',
    'localBound*rdLen>0.0 && localBound*rdLen<rate',
    'return vec4f(field,localBound,reach,1.0)', 'lo.x>0.0 || hi.x<0.0',
    'abs(ll.x)<89.0', 'all(upper<=size-vec2f(1.0))',
    'let field=globalReliefRadialAltitude(pos)-globalReliefSampleHeight(ll.x,ll.y);',
  ]) assert.ok(helper.includes(text), text);
  assert.ok(helper.indexOf('reach>abs(field)/rate*rdLen') < helper.indexOf('let coarse=parentLocalGrid'));
  assert.doesNotMatch(helper, /@binding|texture|globalRelief\[[^\]]+\]\s*=/);
  assert.match(range(result, 'parentLocalAxis').text, /domain.y<0.5/);
  assert.match(range(result, 'parentLocalAxis').text, /domain.x>9.5/);
});

// CPU geometric domain mirror only, not execution of the generated WGSL.
function domain(lon, lat) {
  const width = field.readFloatLE(8), height = field.readFloatLE(12);
  const tileX = field.readFloatLE(44), tileY = field.readFloatLE(48);
  const x = (lon + 180) / 360 * width - .5, y = (90 - lat) / 180 * height - .5;
  const lower = [Math.floor(x) - 1, Math.floor(y) - 1], upper = lower.map(v => v + 3);
  if (Math.abs(lat) >= 89 || lower.some(v => v < 0) || upper[0] > width - 1 || upper[1] > height - 1) return false;
  let lo = [(lower[0] + .5) / width * 360 - 180, 90 - (upper[1] + .5) / height * 180];
  let hi = [(upper[0] + .5) / width * 360 - 180, 90 - (lower[1] + .5) / height * 180];
  const coords = [lon + 180 - tileX * 5, 90 - tileY * 5 - lat];
  const cells = coords.map(v => v * 60 + .5), fl = cells.map(v => Math.floor(v) - 1), fu = fl.map(v => v + 3);
  if (fl.some(v => v < 0) || fu.some(v => v > 601)) return false;
  const low = fl.map(v => (v - .5) / 60), high = fu.map(v => (v - .5) / 60);
  const axis = (a, b) => a > 0 && b < 10 && (b < .5 || a > 9.5 || (a > .5 && b < 9.5));
  if (!axis(low[0], high[0]) || !axis(low[1], high[1])) return false;
  lo = [Math.max(lo[0], tileX * 5 - 180 + low[0]), Math.max(lo[1], 90 - tileY * 5 - high[1])];
  hi = [Math.min(hi[0], tileX * 5 - 180 + high[0]), Math.min(hi[1], 90 - tileY * 5 - low[1])];
  return lo[0] < lon && lon < hi[0] && lo[1] < lat && lat < hi[1] && (lo[0] > 0 || hi[0] < 0);
}

test('actual packet dimensions support fine-interior and active fine-belt domains, not a no-fine substitute', () => {
  assert.equal(field.readFloatLE(8), 2160); assert.equal(field.readFloatLE(12), 1080);
  assert.equal(field.readFloatLE(40), 602);
  assert.deepEqual([field.readFloatLE(44), field.readFloatLE(48)], [35, 12]);
  assert.equal(domain(-.065, 25), true); // Intersection remains negative despite coarse rectangle crossing zero.
  assert.equal(domain(-4.75, 25), true); // Active left smoothstep belt, not weight-one only.
  assert.equal(domain(-4.5, 25), false); // Whole rectangle crosses blend boundary.
  assert.equal(domain(-5, 25), false); assert.equal(domain(5, 25), false);
  assert.equal(domain(0, 25), false); assert.equal(domain(179.99, 25), false);
  assert.equal(domain(-.065, 89.5), false);
});

test('real fine blend derivative needs the contrast term, including signed directional cancellation', () => {
  // Independent calculus identity controls; not GPU rounding/reach proof.
  const smooth = t => t * t * (3 - 2 * t);
  for (let i = 1; i < 40; i++) {
    const east = i / 100, t = east / .5, w = smooth(t), dw = 6 * t * (1 - t) / .5;
    const P = 100 + 2 * east, F = 500 - 3 * east;
    const derivative = (1 - w) * 2 + w * -3 + (F - P) * dw;
    const h = q => (1 - smooth(q / .5)) * (100 + 2 * q) + smooth(q / .5) * (500 - 3 * q);
    const numerical = (h(east + 1e-6) - h(east - 1e-6)) / 2e-6;
    assert.ok(Math.abs(derivative - numerical) < 1e-5);
    assert.ok(Math.abs(derivative - ((1 - w) * 2 + w * -3)) > 1);
  }
});

test('optional coordinator-only Naga validation of actual parent-only and composed modules', t => {
  if (process.env.AIR_PARENT_LOCAL_NAGA !== '1') { t.skip('Explicit compiler execution is coordinator-owned'); return; }
  assert.ok(process.env.AIR_WGSL_VALIDATOR, 'Explicit validator path required');
  for (const actorPlateau of [false, true]) {
    const source = build(canonical, range, { actorPlateau });
    const output = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: source, encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.ifError(output.error); assert.equal(output.status, 0, output.stdout + output.stderr);
  }
});
