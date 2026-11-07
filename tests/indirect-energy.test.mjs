import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, builder, manifest } = await loadRayTransport('glass');
const source = ray.createRayShadingWGSL({ physicalIndirect: true });
const fn = name => builder.functionRange(source, name).text;
const body = text => text.slice(text.indexOf('{') + 1, text.lastIndexOf('}'))
  .replace(/\blet\b/g, 'const').replace(/\bvar\b/g, 'let');
const bounce = new Function('ro', 'rd', 'h', 'u', 'normalize', 'dot', 'max', 'vec3f',
  'getDiffuseSkyColor', 'indirectSunVisibility', 'sunAtmosphereColor', 'solarDiffuseRadianceScale',
  body(fn('secondaryBounceRadiance')));
const indirect = new Function('ro', 'rd', 'hit', 'uv', 'vec3f', 'vec2i', 'floor',
  'uResolution', 'u32', 'max', 'uTime', 'clamp', 'diskBasis', 'pathCosineSample',
  'traceScene', 'secondaryBounceRadiance', body(fn('pathIndirect')));

// Actual generated branch/estimator bodies, scalar equal-channel radiance and
// controlled ray outcomes. No GPU arithmetic or scene visibility is simulated.
function estimate(visible, albedo = 1, radiance = 1) {
  let sample = 0, skyQueries = 0;
  const secondary = (ro, rd, h) => bounce(ro, rd, h,
    { sunDirIntensity: { xyz: 1, w: 0 }, atmosphereParams: { x: 0, z: 1 } },
    x => x, () => 1, Math.max, x => x,
    () => { skyQueries++; return radiance; },
    () => assert.fail('Sun disabled'), () => assert.fail('Sun disabled'), x => x * 0.06);
  const value = indirect(0, 1, { t: 1, emission: 0, normal: 1, color: albedo, reflectivity: 0 }, 1,
    x => x, x => x, Math.floor, () => ({ y: 1 }), x => x, Math.max, () => 0,
    (x, lo, hi) => Math.min(hi, Math.max(lo, x)), () => 1, () => 1,
    () => sample++ < visible ? { t: -1 } : { t: 1, emission: 0, normal: 1, color: 1 }, secondary);
  return { value, skyQueries, rays: sample };
}

test('uniform visible sky returns albedo times radiance without empirical energy scales', () => {
  for (const albedo of [0, 0.2, 0.8, 1]) for (const radiance of [0, 1, 4]) {
    assert.deepEqual(estimate(4, albedo, radiance), { value: albedo * radiance, skyQueries: 4, rays: 4 });
  }
});

test('opaque occlusion suppresses sky instead of renormalizing only visible rays', () => {
  for (let visible = 0; visible <= 4; visible++) {
    assert.deepEqual(estimate(visible), { value: visible / 4, skyQueries: visible, rays: 4 });
  }
});

test('secondary emission and visible direct Sun retain their energy', () => {
  const evaluate = h => bounce(0, 1, h,
    { sunDirIntensity: { xyz: 1, w: 10 }, atmosphereParams: { x: 1, z: 1 } },
    x => x, () => 0.5, Math.max, x => x, () => assert.fail('Opaque hit must not query sky'),
    () => 0.4, () => 0.7, x => x * 0.06);
  assert.equal(evaluate({ t: 1, emission: 2, color: 0.8 }), 1.6);
  assert.equal(evaluate({ t: 1, emission: 0, color: 0.8, normal: 1 }), 0.8 * 0.7 * 0.5 * 0.4 * (10 * 0.06));
});

test('physical policy is indirect-only and does not widen the path admission gates', () => {
  const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false };
  const current = manifest.buildRayPassWGSL(ray, 'indirect', params);
  assert.match(current, /return diffuseSurface \* indirect \* 0\.25;/);
  assert.doesNotMatch(current, /0\.030|0\.25 \* 0\.32/);
  assert.match(current, /getDiffuseSkyColorAt\(ro, rd\)/);
  assert.match(current, /hit\.t < 80\.0 && lineLightCount\(\) < 1/);
  assert.match(current, /hit\.t >= 0\.0 && hit\.isRing < 0\.5 && hit\.isWater < 0\.5/);
  for (const pass of ['direct', 'glass', 'specular', 'glossy', 'atmosphere']) {
    assert.equal(manifest.buildRayPassWGSL(ray, pass, { ...params, physicalIndirect: true }),
      manifest.buildRayPassWGSL(ray, pass, { ...params, physicalIndirect: false }));
  }
  assert.match(manifest.buildRayPassWGSL(ray, 'indirect', { ...params, physicalIndirect: false }), /0\.25 \* 0\.32/);
  for (const physicalIndirect of [null, 1, 'true']) {
    assert.throws(() => ray.createRayShadingWGSL({ physicalIndirect }), /boolean/);
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'indirect', { ...params, physicalIndirect }), /boolean/);
  }
});

test('all four policy combinations equal only the exact three reviewed energy edits', () => {
  for (const pointDiffuseSky of [false, true]) for (const physicalIndirect of [false, true]) {
    const legacy = ray.createRayShadingWGSL({ pointDiffuseSky, physicalIndirect: false });
    const miss = pointDiffuseSky ? 'getDiffuseSkyColorAt(ro, rd)' : 'getDiffuseSkyColor(rd)';
    const hitSky = pointDiffuseSky ? 'getDiffuseSkyColorAt(pos, normalize(h.normal + sunDir * 0.18))'
      : 'getDiffuseSkyColor(normalize(h.normal + sunDir * 0.18))';
    const expected = physicalIndirect ? legacy
      .replace(`return ${miss} * 1.15;`, `return ${miss};`)
      .replace(`  let sky = h.color * ${hitSky} * 0.030;\n  return direct + sky;`, '  return direct;')
      .replace('return diffuseSurface * indirect * (0.25 * 0.32);', 'return diffuseSurface * indirect * 0.25;') : legacy;
    assert.equal(ray.createRayShadingWGSL({ pointDiffuseSky, physicalIndirect }), expected);
  }
});
