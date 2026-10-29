import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const transport = await loadRayTransport('glass');
const { builder, ray, manifest } = transport;
const clean = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const compact = text => text.replace(/\s+/g, ' ').trim();
const fn = (source, name) => clean(builder.functionRange(source, name).text);
const guardPattern = /if\s*\(\s*sunShadow\s*!=\s*0\.0\s*\)\s*\{/g;

function blockEnd(source, open) {
  assert.equal(source[open], '{');
  let depth = 1;
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return i;
  }
  assert.fail('Unbalanced source block');
}

function verifySolarGuard(source, assignment = 'directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody)') {
  const guards = [...source.matchAll(guardPattern)];
  assert.equal(guards.length, 1, 'Exactly one strict zero guard, not an epsilon/positive-only guard');
  const guard = guards[0];
  const open = guard.index + guard[0].lastIndexOf('{');
  const end = blockEnd(source, open);
  const prefix = source.slice(0, guard.index);
  const body = source.slice(open + 1, end);
  const suffix = source.slice(end + 1);
  const ordered = [
    'if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001)',
    'let sunDiff = softSunDiffuse(dot(hit.normal, sunDir));',
    'if (sunDiff > 0.0001)',
    'var sunShadow = 1.0;',
    'if (allowMainShadows > 0.5)',
    `sunShadow = ${assignment};`,
    'if (u.atmosphereParams.z > 0.5 && hit.isGravityBody > 0.5 && hit.t > 500.0)',
    'let cloudShadowView = smoothstep(5000.0, 50000.0, uCameraHeight());',
    'let cloudShadow = exp(-cloudOpticalDepth(pos + hit.normal * 8.0, sunDir, -1.0) * 0.00008);',
    'sunShadow = sunShadow * mix(1.0, cloudShadow, cloudShadowView);',
  ];
  let previous = -1;
  for (const token of ordered) {
    const at = compact(prefix).indexOf(token);
    assert.ok(at > previous, `Visibility predicate/assignment must precede guard: ${token}`);
    previous = at;
  }
  for (const predicate of ['if (allowMainShadows > 0.5)', ordered[6]]) {
    const at = prefix.indexOf(predicate);
    assert.ok(blockEnd(source, source.indexOf('{', at)) < guard.index,
      'Guard must follow, not nest within, optional visibility branches');
  }
  assert.equal(compact(body), compact(`
    var sunColor = vec3f(1.0);
    if (u.atmosphereParams.z > 0.5) {
      sunColor = sunAtmosphereColor(pos);
    }
    outCol = outCol + hit.color * sunColor * sunDiff * sunShadow * solarDiffuseRadianceScale(u.sunDirIntensity.w);
  `), 'Guard encloses the unchanged solar color and contribution only');
  assert.equal((source.match(/sunAtmosphereColor\(pos\)/g) || []).length, 1);
  assert.match(suffix, /^\s*}\s*}\s*if \(hit\.isGravityBody > 0\.5\)/,
    'Night tail must be outside the guard and solar predicates');
  assert.doesNotMatch(source.slice(prefix.indexOf('let sunDir =')), /\breturn\b(?=[\s\S]*let nightSide)/,
    'No solar early return may skip the night tail');
  assert.match(suffix, /outCol = outCol \* mix\(1\.0, 0\.18, deepNight\);/);
  assert.match(suffix, /let cityLights = sampleNightTexture\(hit\.normal\);/);
  assert.match(suffix, /outCol = outCol \+ cityEmission;\s*}\s*return outCol;/);
  return { guard, open, end, body, suffix };
}

const canonical = fn(transport.source, 'shadeInternal');
const cases = [['canonical', canonical, undefined]];
for (const kind of ['direct', 'glass', 'specular']) {
  const name = kind[0].toUpperCase() + kind.slice(1);
  for (const primaryWater of [false, true]) {
    const graph = manifest[`build${name}TransportWGSL`](ray,
      { maxSpheres: 32, primaryWater, cloudTransport: true });
    const source = graph.files[`${kind}-solar-lighting.wgsl`];
    assert.equal(typeof source, 'string');
    cases.push([`${name} split (primaryWater=${primaryWater})`, fn(source, 'shadeSolarInternal'),
      kind === 'direct' ? 'visibility' : undefined]);
  }
}

for (const [label, source, assignment] of cases) {
  test(`${label}: strict zero guard follows visibility and preserves the night tail`, () => {
    const { suffix } = verifySolarGuard(source, assignment);
    assert.equal(compact(suffix), compact(verifySolarGuard(canonical).suffix),
      'Generated split retains the entire canonical night/city tail');
  });
}

test('source-derived guard oracle skips only signed zero, not negative/nonzero/NaN values', () => {
  // JavaScript branch semantics only; this is not WGSL compilation or GPU equality.
  for (const [, source, assignment] of cases) {
    const { guard } = verifySolarGuard(source, assignment);
    const expression = guard[0].slice(guard[0].indexOf('(') + 1, guard[0].lastIndexOf(')'));
    const evaluate = new Function('sunShadow', `return (${expression});`);
    for (const value of [0, -0]) assert.equal(evaluate(value), false);
    for (const value of [-1, -1e-30, 1e-30, 0.5, 1, Infinity, -Infinity, NaN]) {
      assert.equal(evaluate(value), true, `Preserve prior solar branch for ${value}`);
    }
  }
});

test('guard checks reject deliberate missing, misplaced, widened and early-return controls', () => {
  const { guard, open, end, body } = verifySolarGuard(canonical);
  const before = canonical.slice(0, guard.index);
  const after = canonical.slice(end + 1);
  const colorCall = 'sunColor = sunAtmosphereColor(pos);';
  const cloudAssignment = 'sunShadow = sunShadow * mix(1.0, cloudShadow, cloudShadowView);';
  const mutants = [
    ['missing guard', before + body + after],
    ['color outside guard', before + colorCall + canonical.slice(guard.index).replace(colorCall, '')],
    ['visibility inside guard', before.replace(cloudAssignment, '')
      + canonical.slice(guard.index, open + 1) + cloudAssignment + body + '}' + after],
    ['night tail inside guard', before + canonical.slice(guard.index, end) + after.replace(/}\s*$/, '}}')],
    ['epsilon guard', canonical.replace('sunShadow != 0.0', 'sunShadow > 0.0001')],
    ['positive-only guard', canonical.replace('sunShadow != 0.0', 'sunShadow > 0.0')],
    ['zero early return', before + 'if (sunShadow == 0.0) { return outCol; }' + canonical.slice(guard.index)],
  ];
  for (const [label, mutant] of mutants) {
    assert.notEqual(mutant, canonical, label);
    assert.throws(() => verifySolarGuard(mutant), { name: 'AssertionError' }, label);
  }
});
