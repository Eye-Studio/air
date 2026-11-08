import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpticalSpatialVarianceWGSL } from '../shaders/webgpu/optical-spatial-variance.mjs';
import { opticalSpatialVarianceAt } from './helpers/optical-spatial-variance-reference.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('glass'), code = createOpticalSpatialVarianceWGSL(), range = h.builder.functionRange;
const entry = range(code, 'opticalSpatialVarianceMain').text;
function fixture() {
  const value = { size: [9, 9], pixel: [4, 4], mean: new Float32Array(81 * 4), m2: new Float32Array(81 * 4),
    guide: new Float32Array(81 * 4), coverage: new Float32Array(81 * 4), demand: new Uint32Array(4).fill(1), policy: [3, 4, .03, .08] };
  for (let p = 0; p < 81; p++) {
    value.mean.set([5, 5, 5, 4], p * 4); value.m2.set([.5, .5, .5, 8], p * 4);
    value.guide.set([0, 1, 0, 2], p * 4); value.coverage.set([0, 0, 0, 0], p * 4);
  }
  return value;
}

test('same 32B FilterFrame, one compute and seven bindings; absent/invalid inputs clear before reads', () => {
  assert.match(code, /struct FilterFrame \{ size:vec2u, step:u32, reserved:u32, policy:vec4f, \}/);
  assert.deepEqual([...code.matchAll(/@group\(0\) @binding\((\d+)\)/g)].map(m => +m[1]), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal((code.match(/@compute\b/g) ?? []).length, 1);
  assert.match(code, /proxyOut:texture_storage_2d<rgba32float,write>/);
  assert.ok(entry.indexOf('textureStore(proxyOut,pixel,vec4f(0.0))') < entry.indexOf('frame.step!=1u'));
  assert.ok(entry.indexOf('textureLoad(demand,pixel/8,0)') < entry.indexOf('textureLoad(originalMean,pixel,0)'));
  assert.match(entry, /frame.reserved!=0u/); assert.match(code, /mean.w>=2.0&&mean.w<=4096.0&&floor\(mean.w\)==mean.w/);
  for (const name of ['originalMean', 'empiricalM2', 'distributionGuide', 'classCoverage', 'demand', 'proxyOut']) assert.ok(entry.includes(`textureDimensions(${name})`));
});

test('two centered 7x7 passes use geometry/class/depth only; bounded support and focused empirical packet survive', () => {
  assert.equal((entry.match(/for\(var y=-3;y<=3;y\+\+\)/g) ?? []).length, 2);
  assert.match(entry, /support=min\(3.0,moments.w\*0.5\)/);
  assert.match(entry, /if\(support<1.0\)\{textureStore\(proxyOut,pixel,moments\);return;\}/);
  assert.ok(entry.indexOf('weightedMean=weightedMean/weightSum') < entry.indexOf('let delta=other.rgb-weightedMean'));
  const weights = range(code, 'opticalSpatialGeometryWeight').text;
  assert.doesNotMatch(weights, /\.rgb|color|mean|radiance/);
  assert.match(weights, /normalWeight\*classWeight\*depthWeight/);
  assert.doesNotMatch(entry, /other.rgb\*other.rgb|weightedMean\*weightedMean/);
  assert.match(entry, /vec4f\(opticalSpatialProxy\(moments.rgb,deviation,weightSum,center.w\),moments.w\)/);
});

test('homogeneous means retain empirical M2 and an isolated bright outlier raises proxy without color-edge locking', () => {
  const input = fixture(); assert.deepEqual(opticalSpatialVarianceAt(input), [.5, .5, .5, 8]);
  const at = 40 * 4; input.mean.set([54, 54, 54, 4], at); input.m2.set([.46, .46, .46, 8], at);
  const value = opticalSpatialVarianceAt(input); assert.ok(value.slice(0, 3).every(v => v > 100)); assert.equal(value[3], 8);
  // Pairwise weighted dispersion is a second independent check of the F64
  // online oracle for this equal-geometry two-valued neighborhood.
  const kernel = [1, 6, 15, 20, 15, 6, 1]; let total = 0;
  for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) if (x * x + y * y <= 9) total += kernel[x + 3] * kernel[y + 3];
  const fraction = 400 / total, expected = fraction * (1 - fraction) * 49 ** 2 * 4 * 3;
  for (const v of value.slice(0, 3)) assert.ok(Math.abs(v - expected) < 1e-10);
});

test('absence/count/NaN clear; class/depth/normal boundaries suppress neighboring dispersion; focus copies empirical', () => {
  const input = fixture(); input.demand.fill(0); input.mean.fill(NaN);
  assert.deepEqual(opticalSpatialVarianceAt(input), [0, 0, 0, 0]);
  for (const count of [0, 1, 2.5, NaN]) { const a = fixture(); a.mean[40 * 4 + 3] = count; assert.deepEqual(opticalSpatialVarianceAt(a), [0, 0, 0, 0]); }
  const focus = fixture(); focus.m2.set([.125, .25, .5, .5], 40 * 4);
  assert.deepEqual(opticalSpatialVarianceAt(focus), [.125, .25, .5, .5]);
  const base = fixture(); base.mean.set([100, 100, 100, 4], 41 * 4); const open = opticalSpatialVarianceAt(base)[0];
  const classEdge = fixture(); classEdge.mean.set([100, 100, 100, 4], 41 * 4); classEdge.coverage.set([1, 1, 1, 1], 41 * 4);
  assert.equal(opticalSpatialVarianceAt(classEdge)[0], .5);
  const depthEdge = fixture(); depthEdge.mean.set([100, 100, 100, 4], 41 * 4); depthEdge.guide[41 * 4 + 3] = 50;
  assert.ok(opticalSpatialVarianceAt(depthEdge)[0] < open * .01);
  const normalEdge = fixture(); normalEdge.mean.set([100, 100, 100, 4], 41 * 4); normalEdge.guide.set([0, -1, 0, 2], 41 * 4);
  assert.ok(opticalSpatialVarianceAt(normalEdge)[0] < open * .01);
});

test('CPU oracle validates shapes and uses generated proxy scaling without a confidence interpretation', () => {
  const fn = range(code, 'opticalSpatialProxy').text, body = fn.slice(fn.indexOf('{') + 1, -1);
  const evaluate = new Function('empirical', 'deviation', 'weight', 'count', 'max', body);
  assert.equal(evaluate(.5, 20, 10, 4, Math.max), 24);
  assert.equal(evaluate(30, 20, 10, 4, Math.max), 30);
  for (const patch of [{ size: [0, 9] }, { pixel: [9, 0] }, { mean: new Float32Array(4) },
    { demand: new Uint32Array(1) }, { policy: [3, NaN, .03, .08] }]) assert.throws(() => opticalSpatialVarianceAt({ ...fixture(), ...patch }));
  assert.equal(createOpticalSpatialVarianceWGSL(), code);
});
