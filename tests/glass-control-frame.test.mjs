import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { prepareGlassControlFrame } from '../engine/game/glass-control-frame.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';

const intent = { linearVelocity: { x: .12, y: .15, z: .08 }, angularVelocity: { x: .71, y: .23, z: .37 } };

test('shared control frame prepares three continuous steps without committing speculative pose', () => {
  const scene = createGlassLiquidScene(), before = structuredClone(scene);
  const packets = prepareGlassControlFrame(scene, intent, .025);
  assert.equal(packets.length, 3);
  assert.deepEqual(scene, before);
  for (let i = 0; i < packets.length; i++) {
    const p = packets[i];
    assert.equal(p.length, 28); assert(p.every(Number.isFinite));
    assert.equal(p[3], Math.fround(1 / 120));
    assert(p[10] >= Math.hypot(...Object.values(intent.angularVelocity)) / 120);
    if (i) assert.deepEqual(p.slice(12, 20), packets[i - 1].slice(20, 28));
  }
  assert.equal(packets.at(-1)[21], Math.fround(.15 * .025));
});

test('substep duration is bounded and preserves requested elapsed time', () => {
  const scene = createGlassLiquidScene();
  for (const dt of [.001, .01, .02, .05, 16 / 120]) {
    const packets = prepareGlassControlFrame(scene, {}, dt);
    assert(packets.length >= 1 && packets.length <= 16);
    assert(packets.every(p => p[3] <= Math.fround(scene.fixedStep)));
    assert(Math.abs(packets.reduce((sum, p) => sum + p[3], 0) - dt) < 1e-8);
  }
});

test('invalid duration, space and motion reject without changing caller state', () => {
  for (const dt of [0, -1, NaN, Infinity, 17 / 120]) {
    const scene = createGlassLiquidScene(), before = structuredClone(scene);
    assert.throws(() => prepareGlassControlFrame(scene, intent, dt));
    assert.deepEqual(scene, before);
  }
  const scene = createGlassLiquidScene(), before = structuredClone(scene);
  assert.throws(() => prepareGlassControlFrame(scene, { angularVelocity: { x: Infinity, y: 0, z: 0 } }, .025));
  assert.deepEqual(scene, before);
  assert.throws(() => prepareGlassControlFrame({ ...scene, coordinateSpace: 'world' }, intent, .025));
});

test('repeated GPU-style feedback preserves every raw committed quaternion', () => {
  const scene = createGlassLiquidScene();
  for (let frame = 0; frame < 120; frame++) {
    const q = scene.vessel.pose.orientation;
    const packets = prepareGlassControlFrame(scene, intent, .025);
    assert.deepEqual(packets[0].slice(16, 20), new Float32Array([q.x, q.y, q.z, q.w]));
    const last = packets.at(-1);
    scene.vessel.pose = { position: { x: last[20], y: last[21], z: last[22] },
      orientation: { x: last[24], y: last[25], z: last[26], w: last[27] } };
  }
});

test('bad step and late packet failure preserve caller state and packet isolation', () => {
  for (const fixedStep of [0, -1, NaN, Infinity, 2]) {
    const scene = { ...createGlassLiquidScene(), fixedStep }, before = structuredClone(scene);
    assert.throws(() => prepareGlassControlFrame(scene, intent, .025));
    assert.deepEqual(scene, before);
  }
  const scene = createGlassLiquidScene();
  scene.vessel.pose.position.x = 4095.99;
  const before = structuredClone(scene);
  assert.throws(() => prepareGlassControlFrame(scene, { linearVelocity: { x: 1, y: 0, z: 0 } }, .025));
  assert.deepEqual(scene, before);
  const other = createGlassLiquidScene(), packets = prepareGlassControlFrame(other, intent, .025);
  const next = packets[1].slice(), original = structuredClone(other);
  packets[0].fill(0);
  assert.deepEqual(packets[1], next); assert.deepEqual(other, original);
});

test('committed quaternion provenance rejects impostors and preserves pause endpoints', () => {
  const scene = createGlassLiquidScene();
  const options = { vessel: scene.vessel, dt: 0, radius: scene.radius, tolerance: scene.tolerance, authoredAngularPath: 0 };
  for (const raw of [new Float32Array([1, 0, 0, 0]), new Float32Array([0, 0, 0, 2]), new Float32Array([0, 0, 0, -1]),
    new Float32Array([NaN, 0, 0, 1]), new Float32Array([Infinity, 0, 0, 1]), new Float32Array(3), [0, 0, 0, 1]]) {
    assert.throws(() => packLiquidMotionParameters({ ...options, committedPreviousQuaternion: raw }));
  }
  const raw = new Float32Array([0, .21000929176807404, 0, Math.sqrt(1 - .21000929176807404 ** 2)]);
  const q = { x: raw[0], y: raw[1], z: raw[2], w: raw[3] };
  scene.vessel.pose.orientation = { ...q }; scene.vessel.previousPose.orientation = { ...q };
  const packet = packLiquidMotionParameters({ ...options, committedPreviousQuaternion: raw });
  assert.deepEqual(packet.slice(16, 20), raw); assert.deepEqual(packet.slice(24, 28), raw);
  scene.vessel.pose.position.x = .01;
  assert.throws(() => packLiquidMotionParameters({ ...options, committedPreviousQuaternion: raw }));
});
