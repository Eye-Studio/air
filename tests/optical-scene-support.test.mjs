import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotOpticalSceneSupport as snapshot } from '../engine/render/optical-scene-support.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';

function fixture() {
  const positions = new Float32Array([10, 0, 0, 11, 0, 0, 10, 1, 0]);
  const packet = createCharacterPreviousGeometry({ vertexCount: 3, indices: new Uint32Array([0, 1, 2]) });
  packet.update({ positions, poseGeneration: 0 });
  return { scene: { sphereCount: 0, centers: new Float32Array(0), prevCenters: new Float32Array(0), radii: new Float32Array(0), emissions: new Float32Array(0),
    boxCount: 0, boxCenters: new Float32Array(0), boxAxes: new Float32Array(0), boxHalves: new Float32Array(0),
    lineLightCount: 0, lineLightP0: new Float32Array(0), lineLightP1: new Float32Array(0), lineLightMeta: new Float32Array(0) },
    pose: { currentPositions: positions.slice(), currentModelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), previousGeometry: packet },
    cameraPosition: [0, 0, 0], headlamp: { position: [0, 0, 0], radius: .1, intensity: 0 } };
}
function boxes(f, centers, halves, axes) {
  f.scene.boxCount = centers.length / 3; f.scene.boxCenters = Float32Array.from(centers);
  f.scene.boxHalves = Float32Array.from(halves);
  f.scene.boxAxes = Float32Array.from(axes ?? Array.from({ length: centers.length / 3 }, () => [1, 0, 0, 0, 1, 0, 0, 0, 1]).flat());
}
function spheres(f, n) {
  Object.assign(f.scene, { sphereCount: n, centers: new Float32Array(n * 3), prevCenters: new Float32Array(n * 3), radii: new Float32Array(n).fill(1), emissions: new Float32Array(n) });
}

test('full character transforms translation FIRST through F32; previous is already in current origin', () => {
  const f = fixture(), m = f.pose.currentModelMatrix;
  m[0] = 0; m[1] = 1; m[4] = -1; m[5] = 0; m[12] = 3; m[13] = -2; m[14] = 4;
  const a = snapshot(f);
  assert.deepEqual(a.character.current, { min: [2, 8, 4], max: [3, 9, 4] });
  assert.deepEqual(a.character.previous, { min: [10, 0, 0], max: [11, 1, 0] });
  assert.equal(a.character.changed, true);
  const previous = new Float32Array([-6, 0, 0, -5, 0, 0, -6, 1, 0]);
  f.pose.previousGeometry.update({ positions: previous, poseGeneration: 0 });
  assert.equal(snapshot(f).character.previous.min[0], -6, 'no second origin/model application');
});

test('character change tests every F32 position word, not unchanged bounds', () => {
  const f = fixture(); assert.equal(snapshot(f).character.changed, false);
  f.pose.currentPositions.set([11, 0, 0, 10, 0, 0, 10, 1, 0]);
  const result = snapshot(f); assert.deepEqual(result.character.current, result.character.previous);
  assert.equal(result.character.changed, true);
});

test('current transform preserves translation-first cancellation before the final F32 store', () => {
  const f = fixture(), m = f.pose.currentModelMatrix;
  f.pose.currentPositions.fill(1); m[12] = 1e20; m[0] = -1e20; m[4] = 3; m[8] = 2;
  assert.equal(snapshot(f).character.current.min[0], 5);
});

test('rotated OBB AABB clearance and exact unoriented plane deduplication', () => {
  const f = fixture(), s = Math.SQRT1_2;
  boxes(f, [0, 0, 0], [2, 1, 1], [s, s, 0, -s, s, 0, 0, 0, 1]); f.cameraPosition = [5, 0, 0];
  const result = snapshot(f);
  assert.ok(result.clearance <= 5 - 3 * s && result.clearance > 5 - 3 * s - 1e-10);
  assert.equal(result.receiverPlanes.length, 6);
  assert.ok(result.receiverPlanes.every(p => Math.abs(Math.hypot(...p.normal) - 1) < 1e-12));
  boxes(f, [0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1], [1, 0, 0, 0, 1, 0, 0, 0, 1, -1, 0, 0, 0, -1, 0, 0, 0, -1]);
  assert.equal(snapshot(f).receiverPlanes.length, 6);
  boxes(f, [0, 0, 0, 2, 0, 0], [1, 1, 1, 1, 1, 1]);
  assert.equal(snapshot(f).receiverPlanes.length, 7, 'one shared x plane; four y/z planes shared');
});

test('all geometry limits clearance, including nonemitting lines; sphere prior bounds are retained', () => {
  const f = fixture(); spheres(f, 1);
  f.scene.centers.set([3, 0, 0]); f.scene.prevCenters.set([7, 0, 0]);
  let result = snapshot(f); assert.equal(result.clearance, 2); assert.equal(result.lights.length, 0);
  assert.deepEqual(result.spheres[0].previous.min, [6, -1, -1]);
  Object.assign(f.scene, { lineLightCount: 1, lineLightP0: new Float32Array([0, 2, 0]), lineLightP1: new Float32Array([0, 3, 0]), lineLightMeta: new Float32Array([.5, 0]) });
  result = snapshot(f); assert.equal(result.clearance, 1.5);
  f.cameraPosition = [3, 0, 0]; assert.equal(snapshot(f).clearance, 0);
});

test('coplanar finite receiver domains enclose every authored face before deduplication', () => {
  const f = fixture(); boxes(f, [0, 0, 0, 4, 0, 0], [1, 1, 1, 1, 1, 1]);
  const result = snapshot(f);
  const top = result.receiverPlanes.find(p => p.normal[1] === 1 && p.constant === -1);
  assert.ok(top && Object.isFrozen(top) && Object.isFrozen(top.bounds.min));
  assert.ok(top.bounds.min[0] <= -1 && top.bounds.max[0] >= 5, 'do not keep only the first coplanar face');
  assert.ok(top.bounds.min[1] <= 1 && top.bounds.max[1] >= 1);
  f.scene.boxCenters[0] = 100;
  assert.ok(top.bounds.max[0] < 6, 'domain is an owned snapshot');
});

test('clearance uses the same inverse normalized basis as slightly skew finite faces', () => {
  const f = fixture(); boxes(f, [0, 0, 0], [1, 1, 1], [1, 0, 0, 4e-7, 1, 0, 0, 0, 1]);
  f.cameraPosition = [0, 3, 0];
  const result = snapshot(f), n = Math.fround(4e-7);
  const trueYExtent = Math.sqrt(1 + n * n) + n;
  assert.ok(result.clearance <= 3 - trueYExtent && result.clearance > 3 - trueYExtent - 1e-10);
});

test('emitter boxes include emitting spheres, capsule radius and finite headlamp; limit never truncates', () => {
  const f = fixture(); spheres(f, 1); f.scene.centers.set([3, 0, 0]); f.scene.emissions[0] = 2;
  Object.assign(f.scene, { lineLightCount: 1, lineLightP0: new Float32Array([0, 2, 0]), lineLightP1: new Float32Array([1, 3, 0]), lineLightMeta: new Float32Array([.5, 2]) });
  f.headlamp.intensity = 1; const result = snapshot(f); assert.equal(result.lights.length, 3);
  assert.deepEqual(result.lights[1], { min: [-.5, 1.5, -.5], max: [1.5, 3.5, .5] });
  assert.deepEqual(result.lights[2], { min: [-.1, -.1, -.1], max: [.1, .1, .1] });
  const g = fixture(); spheres(g, 17); g.scene.emissions.fill(1); assert.throws(() => snapshot(g), /emitter limit/);
});

test('too many distinct receiver faces are explicitly incomplete, with bounded fresh results', () => {
  const f = fixture(); const centers = Array.from({ length: 6 }, (_, i) => [i * 10, i * 20, i * 30]).flat();
  boxes(f, centers, new Array(18).fill(1)); const result = snapshot(f);
  assert.equal(result.planesComplete, false); assert.equal(result.receiverPlanes.length, 32);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.character.current.min));
  f.pose.currentPositions.fill(0); f.scene.boxCenters.fill(0); f.cameraPosition[0] = 99;
  assert.deepEqual(result.character.current.min, [10, 0, 0]);
  assert.equal(result.receiverPlanes[0].constant, 1);
});

test('malformed count/arrays/pose/headers and overflow reject instead of producing partial support', () => {
  const mutations = [f => { f.scene.sphereCount = -1; }, f => { f.scene.boxCount = 33; },
    f => { f.scene.lineLightCount = 9; }, f => { f.scene.centers = []; },
    f => { f.scene.sphereCount = 1; }, f => { f.cameraPosition = [0, , 0]; },
    f => { f.headlamp.radius = -1; }, f => { f.pose.currentModelMatrix[3] = 1; },
    f => { f.pose.currentPositions[0] = NaN; }, f => { f.pose.currentModelMatrix[0] = 3e38; f.pose.currentPositions[0] = 3e38; },
    f => { f.pose.previousGeometry.data[4] = 15; }, f => { f.pose.previousGeometry.data[6]--; },
    f => { f.pose.previousGeometry.data[16] = 0x7f800000; }, f => { f.pose.previousGeometry.data[25] = 3; },
    f => { f.pose.previousGeometry.data[9] = 1; }, f => { boxes(f, [0, 0, 0], [-1, 1, 1]); },
    f => { boxes(f, [0, 0, 0], [1, 1, 1], [0, 0, 0, 0, 1, 0, 0, 0, 1]); }];
  for (const mutate of mutations) { const f = fixture(); mutate(f); assert.throws(() => snapshot(f)); }
  if (typeof SharedArrayBuffer === 'function') {
    const f = fixture(); f.scene.centers = new Float32Array(new SharedArrayBuffer(0)); assert.throws(() => snapshot(f), /nonshared/);
  }
});
