import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpticalGameController } from '../env/browser/optical-game.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const prepared = [], posed = [], positions = new Float32Array([-.3, .2, 4, .3, .2, 4, 0, 1.5, 4]);
  const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const geometry = createCharacterPreviousGeometry({ indices: new Uint32Array([0, 1, 2]), vertexCount: 3 });
  geometry.update({ positions, poseGeneration: 0 });
  let fail = false;
  const status = { ready: false, character: { pending: false, inFlight: 0 }, view: { graph: { encoded: false, inFlight: 0 } } };
  const rhi = { backend: 'webgpu', getOpticalViewStatus: () => status,
    async prepareOpticalView(spec) { prepared.push(spec); if (fail) throw Error('driver rejected'); status.ready = spec.enabled; return spec.enabled; } };
  const character = { prepareOpticalGeometry(value) { posed.push(value.enabled); },
    createOpticalGeometrySnapshot({ generation }) { return { generation, previousGeneration: generation - 1,
      previousValid: generation > 1, previousGeometry: geometry, currentPositions: positions, currentModelMatrix: matrix }; } };
  const options = { rhi, character, sceneMode: 'lab-room', visible: true, width: 96, height: 64,
    stereo: false, compare: false, frameGeneration: false, solverMode: 0, dofMode: 3, aperture: .03,
    reflections: true, glossy: false, forced: false, clouds: false, water: false, rigid: false };
  const scene = { sphereCount: 0, centers: new Float32Array(), prevCenters: new Float32Array(), radii: new Float32Array(), emissions: new Float32Array(),
    boxCount: 1, boxCenters: new Float32Array([0, -1, 0]), boxHalves: new Float32Array([20, .1, 20]),
    boxAxes: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), lineLightCount: 0,
    lineLightP0: new Float32Array(), lineLightP1: new Float32Array(), lineLightMeta: new Float32Array(), motionValid: true };
  const packet = () => ({ render: { baseFrame: { renderWidth: 96, renderHeight: 64, fov: 60, aperture: .03,
    focusDist: 4, dofMode: 3, characterInRayScene: true, enableReflections: 1,
    playerLightPos: { x: 0, y: 0, z: 0 }, playerLightIntensity: 0 }, scene,
    views: [{ camPos: { x: 0, y: 0, z: 0 }, renderOrigin: { x: 0, y: 0, z: 0 },
      camForward: { x: 0, y: 0, z: 1 }, camRight: { x: 1, y: 0, z: 0 }, camUp: { x: 0, y: 1, z: 0 } }] } });
  const controller = createOpticalGameController();
  return { controller, options, status, prepared, posed, positions, geometry, matrix, scene, packet,
    fail() { fail = true; }, async ready() { assert.equal(controller.beforeUpdate(options), false); await tick();
      assert.equal(controller.beforeUpdate(options), true); } };
}

test('only explicit supported scenes prepare; character demand precedes snapshot and busy slots skip before pose', async () => {
  const f = fixture();
  assert.equal(f.controller.beforeUpdate({ ...f.options, sceneMode: 'earth' }), false); await tick(); assert.equal(f.prepared.length, 0);
  await f.ready(); assert.deepEqual(f.posed, [true]); assert.equal(f.controller.canPresent(), true);
  assert.deepEqual(f.prepared[0].capacity, [128, 128]);
  f.status.character.inFlight = 3; assert.equal(f.controller.canPresent(), false); assert.equal(f.controller.getStatus().generation, 0);
  f.status.character.inFlight = 0; f.status.view.graph.encoded = true; assert.equal(f.controller.canPresent(), false);
  f.status.view.graph.encoded = false; assert.equal(f.controller.canPresent(), true);
  const pose = f.controller.snapshotAfterUpdate(); assert.equal(pose.generation, 1);
  assert.throws(() => f.controller.snapshotAfterUpdate(), /already pending/); f.controller.discard();
});
test('static full geometry retains local history, discard resets it, and sample sequences never repeat the first cycle', async () => {
  const f = fixture(); await f.ready();
  f.controller.snapshotAfterUpdate(); const first = f.controller.buildPacket(f.packet(), { transportKey: 'authored' });
  assert.equal(first.reactivePlan.global, true); assert.equal(first.sequence.sampleIndex, 0); f.controller.commit();
  f.controller.beforeUpdate(f.options); f.controller.snapshotAfterUpdate();
  const second = f.controller.buildPacket(f.packet(), { transportKey: 'authored' });
  assert.equal(second.reactivePlan.global, false); assert.equal(second.reactivePlan.rectCount, 0);
  assert.equal(second.sequence.sampleIndex, 1); assert.equal(second.frame.opticsEpoch, first.frame.opticsEpoch);
  f.controller.discard(); assert.equal(f.controller.getStatus().lastSubmittedGeneration, null);
  f.controller.snapshotAfterUpdate(); assert.equal(f.controller.buildPacket(f.packet(), { transportKey: 'authored' }).reactivePlan.global, true);
});
test('camera translation is detected across changing render origins without an artificial origin-epoch cut', async () => {
  const f = fixture(); await f.ready(); f.controller.snapshotAfterUpdate();
  const first = f.controller.buildPacket(f.packet(), { transportKey: 'scene' }); f.controller.commit();
  f.controller.beforeUpdate(f.options); f.controller.snapshotAfterUpdate(); const packet = f.packet();
  packet.render.views[0].renderOrigin.x = .1;
  const next = f.controller.buildPacket(packet, { transportKey: 'scene' });
  assert.equal(next.frame.originEpoch, first.frame.originEpoch); assert.equal(next.frame.opticsEpoch, first.frame.opticsEpoch);
  assert.ok(next.reactivePlan.flags & 4, 'view-dependent reflected receivers must reset even with stationary local camera');
});
test('optical and light/material changes cut history, exposure alone does not', async () => {
  const f = fixture(); await f.ready(); f.controller.snapshotAfterUpdate();
  const initial = f.controller.buildPacket(f.packet(), { transportKey: 'scene' }); f.controller.commit();
  f.controller.snapshotAfterUpdate(); const exposed = f.packet(); exposed.render.baseFrame.exposure = 7;
  const unchanged = f.controller.buildPacket(exposed, { transportKey: 'scene' });
  assert.equal(unchanged.frame.opticsEpoch, initial.frame.opticsEpoch); assert.equal(unchanged.reactivePlan.global, false); f.controller.commit();
  f.controller.snapshotAfterUpdate(); const focus = f.packet(); focus.render.baseFrame.focusDist = 3;
  const changed = f.controller.buildPacket(focus, { transportKey: 'other lighting' });
  assert.ok(changed.frame.opticsEpoch > initial.frame.opticsEpoch); assert.ok(changed.frame.transportEpoch > initial.frame.transportEpoch);
  assert.equal(changed.reactivePlan.global, true);
});
test('movement inside identical character bounds remains reactive, and directional shadows explicitly force full support', async () => {
  const f = fixture(); await f.ready(); f.controller.snapshotAfterUpdate(); f.controller.buildPacket(f.packet(), { transportKey: 'scene' }); f.controller.commit();
  f.positions.set([.3, .2, 4, -.3, .2, 4, 0, 1.5, 4]); f.controller.snapshotAfterUpdate();
  const packet = f.packet(); packet.render.baseFrame.enableSun = 1; packet.render.baseFrame.sunIntensity = 1;
  const changed = f.controller.buildPacket(packet, { transportKey: 'scene' });
  assert.ok(changed.reactivePlan.global); assert.ok(changed.reactivePlan.reasons.includes('unqualified-directional-shadow-support'));
});
test('preparation failure latches without retries; Off and close never snapshot or commit unpublished frames', async () => {
  const f = fixture(); f.fail(); f.controller.beforeUpdate(f.options); await tick();
  for (let i = 0; i < 5; i++) assert.equal(f.controller.beforeUpdate(f.options), false);
  assert.equal(f.prepared.length, 1); assert.equal(f.controller.getStatus().reason, 'failed');
  assert.equal(f.controller.snapshotAfterUpdate(), null); assert.throws(() => f.controller.commit(), /submitted/);
  f.controller.dispose(); assert.equal(f.controller.beforeUpdate(f.options), false);
});
test('closing before the preparation microtask runs cannot start late GPU compilation', async () => {
  const f = fixture(); f.controller.beforeUpdate(f.options); f.controller.dispose(); await tick();
  assert.equal(f.prepared.length, 0); assert.equal(f.controller.getStatus().closed, true);
});
test('the next complete aperture cycle changes its seed instead of reusing the first 64 samples', async () => {
  const f = fixture(); await f.ready();
  for (let i = 0; i < 65; i++) {
    f.controller.snapshotAfterUpdate(); const next = f.controller.buildPacket(f.packet(), { transportKey: 'scene' });
    assert.equal(next.sequence.sampleIndex, i % 64); assert.equal(next.sequence.seed, Math.floor(i / 64)); f.controller.commit();
  }
});
test('actor plus 32 moving spheres resets the complete view instead of exceeding or truncating caster support', async () => {
  const f = fixture(); await f.ready();
  Object.assign(f.scene, { sphereCount: 32, centers: Float32Array.from({ length: 96 }, (_, i) => [5, 0, 4][i % 3]),
    prevCenters: Float32Array.from({ length: 96 }, (_, i) => [4, 0, 4][i % 3]),
    radii: new Float32Array(32).fill(.1), emissions: new Float32Array(32) });
  f.controller.snapshotAfterUpdate(); f.controller.buildPacket(f.packet(), { transportKey: 'scene' }); f.controller.commit();
  f.positions.set([.3, .2, 4, -.3, .2, 4, 0, 1.5, 4]); f.controller.snapshotAfterUpdate();
  const frame = f.controller.buildPacket(f.packet(), { transportKey: 'scene' });
  assert.ok(frame.reactivePlan.global); assert.ok(frame.reactivePlan.reasons.includes('dynamic-caster-work-limit'));
  assert.deepEqual(frame.reactivePlan.rects, [[0, 0, 96, 64]]); assert.equal(f.controller.getStatus().support.dynamicCasters, 33);
});
test('authored Lab fixtures supply complete bounded receiver planes rather than forcing every moving frame FULL', async () => {
  const root = {};
  vm.runInNewContext(readFileSync(new URL('../engine/scene-lab-room.js', import.meta.url), 'utf8'), { window: root });
  const lab = root.EngineSceneLabRoom.createLabRoomScene({ maxSpheres: 32, playerIndex: 0, sceneSeed: 42 });
  const f = fixture(), boxes = lab.sceneObjects.filter(o => o.type === 'box'), lines = lab.sceneObjects.filter(o => o.type === 'lineLight');
  Object.assign(f.scene, { boxCount: boxes.length,
    boxCenters: Float32Array.from(boxes.flatMap(o => [o.center.x, o.center.y, o.center.z])),
    boxHalves: Float32Array.from(boxes.flatMap(o => [o.half.x, o.half.y, o.half.z])),
    boxAxes: Float32Array.from(boxes.flatMap(o => [o.axisX, o.axisY, o.axisZ].flatMap(a => [a.x, a.y, a.z]))),
    lineLightCount: lines.length,
    lineLightP0: Float32Array.from(lines.flatMap(o => [o.p0.x, o.p0.y, o.p0.z])),
    lineLightP1: Float32Array.from(lines.flatMap(o => [o.p1.x, o.p1.y, o.p1.z])),
    lineLightMeta: Float32Array.from(lines.flatMap(o => [o.radius, o.emission])) });
  await f.ready(); f.controller.snapshotAfterUpdate(); f.controller.buildPacket(f.packet(), { transportKey: 'lab' }); f.controller.commit();
  f.positions[0] -= .01; f.controller.snapshotAfterUpdate();
  const frame = f.controller.buildPacket(f.packet(), { transportKey: 'lab' });
  assert.equal(f.controller.getStatus().support.planesComplete, true);
  // Camera is on the floor in this synthetic pose: unsupported clearance may
  // still force FULL, but the authored receiver-plane inventory must not.
  assert.ok(!frame.reactivePlan.reasons.includes('incomplete-receiver-planes'));
});
