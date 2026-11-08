import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleApertureRadialStrata, packApertureRadialStrataFrame } from '../engine/render/aperture-radial-strata.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { withRadialStrataSampling, restoreRadialStrataSource, APERTURE_RADIAL_STRATA_BODIES } from '../shaders/webgpu/aperture-radial-strata.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const scoped = withRadialStrataSampling(h);
const source = h.ray.createRayAperturePixelSamplingWGSL(), code = scoped.ray.createRayAperturePixelSamplingWGSL();

test('scoped aliases replace only the exact lens body; all original functions and packet bytes remain intact', () => {
  assert.equal(restoreRadialStrataSource(code, { h }), source);
  assert.equal(scoped.window.EngineShaderChunks.webgpuRay, scoped.ray);
  assert.equal(h.window.EngineShaderChunks.webgpuRay, h.ray);
  assert.notEqual(scoped.ray, h.ray); assert.notEqual(scoped.window, h.window);
  for (const name of Object.keys(h.ray)) if (name !== 'createRayAperturePixelSamplingWGSL') assert.equal(scoped.ray[name], h.ray[name]);
  assert.equal(h.ray.createRayAperturePixelSamplingWGSL(), source);
  assert.equal(scoped.manifest, h.manifest);
  for (const name of ['aperturePixelHash', 'aperturePixelMidpoint', 'aperturePixelSequenceValid'])
    assert.equal(h.builder.functionRange(code, name).text, h.builder.functionRange(source, name).text);
  const body = h.builder.functionRange(code, 'aperturePixelLensAt').text;
  assert.match(body, /let q = sequence.x;/); assert.match(body, /let strata = sequence.y;/);
  assert.doesNotMatch(body, /switch|\/ 4u|% 4u/);
  assert.match(body, /if \(squared >= 1.0\) \{ point \*= 0.9999990463256836 \/ sqrt\(squared\); \}/);
  for (const count of [4, 8, 64, 4096]) {
    const input = { sampleIndex: count - 1, count, seed: 0, enabled: true };
    assert.deepEqual(packApertureRadialStrataFrame(input), packAperturePixelFrame(input));
  }
});

test('all sample indices cover their own radial strata with F32 boundary tolerance and deterministic finite unit-disc points', () => {
  for (const count of [4, 8, 64, 4096]) for (const pixel of [[0, 0], [0xffffffff, 0xffffffff], [412, 149]])
    for (let sampleIndex = 0; sampleIndex < count; sampleIndex++) {
      const args = { pixel, sampleIndex, count, seed: 0 }, point = sampleApertureRadialStrata(args);
      assert.deepEqual(point, sampleApertureRadialStrata(args)); assert.ok(point.every(v => Number.isFinite(v) && v === Math.fround(v)));
      const squared = point[0] ** 2 + point[1] ** 2;
      assert.ok(squared < 1); assert.ok(squared >= sampleIndex / count - 3e-7 && squared <= (sampleIndex + 1) / count + 3e-7);
    }
  assert.notDeepEqual(sampleApertureRadialStrata({ pixel: [412, 149], sampleIndex: 0, count: 4 }),
    sampleApertureRadialStrata({ pixel: [412, 149], sampleIndex: 0, count: 4, seed: 1 }));
});

test('dense per-pixel annuli and angles distribute over the disc without forced quartet covariance/confidence claims', () => {
  for (const count of [4, 8, 16, 64]) {
    let radius2 = 0, xx = 0, yy = 0, xsum = 0, ysum = 0; const angles = new Uint32Array(16), annuli = new Uint32Array(4);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) for (let sampleIndex = 0; sampleIndex < count; sampleIndex++) {
      const [a, b] = sampleApertureRadialStrata({ pixel: [x, y], sampleIndex, count, seed: 0 });
      const r2 = a * a + b * b; radius2 += r2; xx += a * a; yy += b * b; xsum += a; ysum += b;
      angles[Math.min(15, Math.floor((Math.atan2(b, a) + Math.PI) / (2 * Math.PI) * 16))]++;
      annuli[Math.min(3, Math.floor(r2 * 4))]++;
    }
    const n = 4096 * count;
    assert.ok(Math.abs(radius2 / n - .5) < .004); assert.ok(Math.abs(xx / n - .25) < .007 && Math.abs(yy / n - .25) < .007);
    assert.ok(Math.abs(xsum / n) < .01 && Math.abs(ysum / n) < .01);
    for (const value of annuli) assert.ok(Math.abs(value / n - .25) < .002);
    for (const value of angles) assert.ok(Math.abs(value / n - 1 / 16) < .008);
  }
});

test('all 17 actual transport modules restore exactly to canonical source, including stages without sampling', () => {
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
  const graph = context => {
    const g = createApertureTransportGraph({ h: context, params, features: { reflections: true, glossy: true } });
    return [g.primary, g.centerPrimary, ...g.roles.flatMap(r => Object.values(r.graph.files))];
  };
  const before = graph(h), after = graph(scoped); assert.equal(before.length, 17); assert.equal(after.length, 17);
  let changed = 0;
  after.forEach((value, i) => { assert.equal(restoreRadialStrataSource(value, { h }), before[i]); changed += value !== before[i]; });
  assert.ok(changed > 0); assert.deepEqual(graph(h), before);
});

test('unknown/duplicate function drift and invalid inputs reject rather than silently changing the sampler contract', () => {
  for (const sourceCode of [source.replace('let q = sequence.x / 4u;', 'let q = 0u;'), source + '\nfn unknown() {}',
    source.replace('0x7feb352du', '0x7feb352cu'), source + APERTURE_RADIAL_STRATA_BODIES.original]) {
    const bad = { ...h, ray: { ...h.ray, createRayAperturePixelSamplingWGSL: () => sourceCode } };
    assert.throws(() => withRadialStrataSampling(bad));
  }
  assert.throws(() => withRadialStrataSampling(scoped));
  for (const value of [source, code + APERTURE_RADIAL_STRATA_BODIES.replacement, code.replace('let q = sequence.x;', 'let q = 1u;')])
    assert.throws(() => restoreRadialStrataSource(value, { h }));
  assert.equal(restoreRadialStrataSource('fn unrelated() {}', { h }), 'fn unrelated() {}');
  const valid = { pixel: [0, 0], sampleIndex: 0, count: 4, seed: 0 };
  for (const patch of [{ count: 3 }, { count: 4100 }, { count: 4.5 }, { count: '4' }, { sampleIndex: -1 },
    { sampleIndex: 4 }, { seed: -1 }, { seed: 2 ** 32 }, { pixel: [0, -1] }, { pixel: [0, ,] }, { pixel: new Uint32Array(2) }])
    assert.throws(() => sampleApertureRadialStrata({ ...valid, ...patch }));
  assert.throws(() => packApertureRadialStrataFrame({ ...valid, enabled: 1 }));
});
