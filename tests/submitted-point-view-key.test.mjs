import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createSubmittedPointViewKey as key } from '../engine/render/submitted-point-view-key.mjs';
import { POINT_VIEW_RAY_WORDS, boundPrimaryCameraDirections } from '../engine/terrain/point-view-qualification.mjs';

function frame() {
  const uniforms = Array(124).fill(0);
  uniforms[0] = 640; uniforms[1] = 480; uniforms[7] = 65;
  uniforms[74] = -1; uniforms[76] = 1; uniforms[81] = 1; uniforms[119] = 1;
  return { serial: 1, generation: 2, width: 640, height: 480,
    view: { x: 0, y: 0, width: 640, height: 480, uniforms, source: 'single-point-v3', sourceFrame: [] } };
}
const fromBits = bits => new Float32Array(new Uint32Array([bits]).buffer)[0];
const bitsOf = value => new Uint32Array(new Float32Array([value]).buffer)[0];

test('geometry key uses the exact shared ray words, not serial, time, exposure or AA phase', () => {
  assert.deepEqual(POINT_VIEW_RAY_WORDS, [0, 1, 2, 4, 5, 6, 7, 56, 57, 58, 59, 72, 73, 74, 76, 77, 78, 80, 81, 82, 89, 119]);
  const f = frame(), expected = key(f);
  assert.deepEqual(expected.camera, POINT_VIEW_RAY_WORDS.map(i => bitsOf(f.view.uniforms[i])));
  f.serial++; f.time = 123; f.exposure = 8;
  for (let i = 0; i < 124; i++) {
    if (POINT_VIEW_RAY_WORDS.includes(i)) continue;
    f.view.uniforms[i] = 1;
    assert.deepEqual(key(f), expected, `nongeometry word ${i}`);
  }
  for (const phase of [0, 1, 2, 3, 4]) {
    f.view.uniforms[107] = phase;
    assert.deepEqual(key(f), expected, `AA phase ${phase}`);
  }
});

test('all unconstrained geometry words preserve one-bit differences and signed zero without epsilon', () => {
  for (const i of POINT_VIEW_RAY_WORDS.filter(i => ![0, 1, 2].includes(i))) {
    const f = frame(); f.view.uniforms[i] = 1;
    const a = key(f); f.view.uniforms[i] = fromBits(0x3f800001);
    const b = key(f), index = POINT_VIEW_RAY_WORDS.indexOf(i);
    assert.equal(a.camera[index], 0x3f800000); assert.equal(b.camera[index], 0x3f800001);
    assert.notDeepEqual(a, b, `one-bit word ${i}`);
    if (i === 7) continue; // FOV zero is outside the mono camera contract.
    f.view.uniforms[i] = 0; const positive = key(f);
    f.view.uniforms[i] = -0; const negative = key(f);
    assert.equal(positive.camera[index], 0); assert.equal(negative.camera[index], 0x80000000);
    assert.notDeepEqual(positive, negative, `signed-zero word ${i}`);
  }
});

test('declared real coverage phases share identity while coverage Y geometry remains distinct', () => {
  const f = frame(), original = key(f), coveragePhases = [0, 1, 2, 3, 4];
  for (const phase of coveragePhases) {
    f.view.uniforms[107] = phase;
    assert.deepEqual(key(f), original);
    const bounds = boundPrimaryCameraDirections(f.view.uniforms, { x0: 0, y0: 0, x1: 640, y1: 480 }, { coveragePhases });
    assert.equal(bounds.length, 3);
    assert.ok(bounds.every(([lo, hi]) => Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi));
  }
  f.view.uniforms[119] = -1;
  assert.notDeepEqual(key(f), original);
});

test('target generation, dimensions, capability and every source-frame word are identity', () => {
  for (const source of ['full', 'overview-v1', 'single-point-v3', 'point-pair-v3-v4']) {
    const f = frame(); f.view.source = source;
    assert.equal(key(f).source, source);
  }
  const original = key(frame());
  for (const mutate of [f => f.generation++, f => { f.width++; f.view.width++; f.view.uniforms[0]++; },
    f => { f.height++; f.view.height++; f.view.uniforms[1]++; }, f => { f.view.source = 'full'; }]) {
    const f = frame(); mutate(f); assert.notDeepEqual(key(f), original);
  }
  const f = frame(); f.view.sourceFrame = Array(32).fill(1);
  const initial = key(f);
  for (let i = 0; i < 32; i++) {
    f.view.sourceFrame[i] = fromBits(0x3f800001);
    assert.equal(key(f).sourceFrame[i], 0x3f800001); assert.notDeepEqual(key(f), initial);
    f.view.sourceFrame[i] = 1;
  }
  f.view.sourceFrame[0] = 0; const positive = key(f);
  f.view.sourceFrame[0] = -0; assert.notDeepEqual(key(f), positive);
  const snapshot = key(f); f.view.uniforms[5] = 99; f.view.sourceFrame[1] = 99;
  assert.equal(snapshot.sourceFrame[1], 0x3f800000);
  assert.notDeepEqual(key(f), snapshot);
});

test('malformed, partial, stale-shape, stereo and non-f32 packets fail closed', () => {
  for (const value of [null, undefined, {}, [], 1]) assert.equal(key(value), null);
  const mutations = [
    ...[0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(n => f => { f.generation = n; }),
    ...['width', 'height'].flatMap(k => [0, -1, 1.5, 32769, NaN, Infinity].map(n => f => { f[k] = n; })),
    f => { delete f.view; }, f => { f.view = {}; },
    ...['x', 'y', 'width', 'height'].map(k => f => { f.view[k]++; }),
    f => { f.view.uniforms[0]++; }, f => { f.view.uniforms[1]++; }, f => { f.view.uniforms[2] = 1; },
    ...[0, -1, 180, 181].map(n => f => { f.view.uniforms[7] = n; }),
    ...['', 'unknown', null, 1].map(s => f => { f.view.source = s; }),
    f => { f.view.uniforms.pop(); }, f => { f.view.uniforms.push(0); },
    f => { f.view.uniforms = new Float32Array(f.view.uniforms); },
    f => { delete f.view.uniforms[6]; },
    ...[NaN, Infinity, -Infinity, 0.1, undefined, null, '1'].map(n => f => { f.view.uniforms[100] = n; }),
    f => { delete f.view.sourceFrame; }, f => { f.view.sourceFrame = new Float32Array(32); },
    ...[1, 31, 33].map(n => f => { f.view.sourceFrame = Array(n).fill(0); }),
    f => { f.view.sourceFrame = Array(32); },
    ...[NaN, Infinity, 0.1, null, undefined].map(n => f => { f.view.sourceFrame = Array(32).fill(0); f.view.sourceFrame[9] = n; }),
  ];
  for (const [i, mutate] of mutations.entries()) { const f = frame(); mutate(f); assert.equal(key(f), null, `malformed case ${i}`); }
});

test('RHI submitted-view getter clones the last successful packet and rejects retired targets', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const start = source.indexOf('      getSubmittedPrimaryView() {');
  const end = source.indexOf('      setPrimaryPointSeedEnabled(', start);
  assert.ok(start > 0 && end > start);
  const context = { structuredClone, disposed: false, primaryFrame: null, targets: { state: { generation: 2 } } };
  vm.createContext(context);
  vm.runInContext('this.api = ({' + source.slice(start, end) + '});', context);
  assert.equal(context.api.getSubmittedPrimaryView(), null);
  context.primaryFrame = frame();
  const copy = context.api.getSubmittedPrimaryView();
  assert.deepEqual(copy, context.primaryFrame); assert.notEqual(copy, context.primaryFrame);
  copy.view.uniforms[5] = 99; copy.view.sourceFrame.push(1);
  assert.equal(context.primaryFrame.view.uniforms[5], 0); assert.equal(context.primaryFrame.view.sourceFrame.length, 0);
  context.targets.state.generation++;
  assert.equal(context.api.getSubmittedPrimaryView(), null);
  context.targets.state.generation = 2; context.disposed = true;
  assert.equal(context.api.getSubmittedPrimaryView(), null);
});
