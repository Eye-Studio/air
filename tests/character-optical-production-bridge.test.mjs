import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createCharacterOpticalPoseHistory } from '../engine/character/optical-pose-history.mjs';

const source = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const matrix = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const begin = source.indexOf('    prepareOpticalGeometry('), end = source.indexOf('    getHeadlampPosition()', begin);
const shadowBegin = source.indexOf('    buildShadowBvh()'), shadowEnd = source.indexOf('    buildRayMesh(', shadowBegin);
const originBegin = source.indexOf('      if (opticalPoseEnabled) {'), originEnd = source.indexOf('\n    },', originBegin);
assert.ok(begin > 0 && end > begin && shadowEnd > shadowBegin && originEnd > originBegin);
function fixture() {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), modelMatrix = matrix();
  const context = { Float32Array, positions, modelMatrix, prevPositions: positions.slice(), prevModelMatrix: matrix(),
    prevViewProjMatrix: matrix(), viewProjMatrix: matrix(), indices: new Uint32Array([0, 1, 2]), vertexCount: 3, uvs: new Float32Array(6),
    creates: 0, createCharacterOpticalPoseHistory(options) { context.creates++; return createCharacterOpticalPoseHistory(options); },
    viewMotionApi: { commitPresentedViews() { const eyeRelative = matrix(); eyeRelative[12] = -9999; return { model: eyeRelative, viewProj: matrix() }; }, resetMotionCorrespondence() {} },
    createCharacterShadowBvh() { return { refit(positions, uvs, model) { return { positions, uvs, model }; } }; },
    createCharacterShadowGpuPlan() { return { topology: true }; } };
  const layer = vm.runInNewContext(`(() => {
    let opticalPoseHistory = null, pendingOpticalPose = null, opticalPoseEnabled = false, opticalOriginValid = false, opticalRenderOrigin = null;
    let shadowBvh = null, shadowGpuPlan = null;
    return { ${source.slice(begin, end)} ${source.slice(shadowBegin, shadowEnd)}
      updateOrigin(state) { ${source.slice(originBegin, originEnd)} }
    };
  })()`, context);
  return { layer, context, positions, model: modelMatrix, origin(value = { x: 0, y: 0, z: 0 }) { layer.updateOrigin({ renderOrigin: value }); } };
}
const previous = ticket => {
  const d = ticket.previousGeometry.data;
  return Array.from(new Float32Array(d.buffer, d[4] * 4, d[2] * 3));
};

test('ordinary character keeps optical Off free of bridge creation and original live shadow inputs', () => {
  const f = fixture(); f.layer.prepareOpticalGeometry(); f.origin(); f.layer.commitPresentedPose();
  assert.equal(f.context.creates, 0); assert.equal(f.layer.hasPendingOpticalPose(), false);
  assert.throws(() => f.layer.createOpticalGeometrySnapshot({ generation: 1 }), /Update/);
  for (const input of [f.layer.buildShadowBvh(), f.layer.getShadowGpuInput()]) {
    assert.equal(input.positions, f.positions); assert.equal(input.model, f.model);
  }
});

test('production methods snapshot root/skin/origin and commit only the private presented optical ticket', () => {
  const f = fixture(); f.layer.prepareOpticalGeometry({ enabled: true });
  assert.throws(() => f.layer.createOpticalGeometrySnapshot({ generation: 1 }), /Update/);
  f.model[12] = 2; f.origin({ x: 1e12, y: 0, z: 0 });
  const first = f.layer.createOpticalGeometrySnapshot({ generation: 1 });
  assert.equal(first.previousValid, false); assert.equal(first.commit, undefined);
  f.positions[0] = 99; f.model[12] = 100;
  for (const input of [f.layer.buildShadowBvh(), f.layer.getShadowGpuInput()]) {
    assert.equal(input.positions, first.currentPositions); assert.equal(input.model, first.currentModelMatrix);
    assert.equal(input.positions[0], 0); assert.equal(input.model[12], 2);
  }
  f.layer.commitPresentedPose(); assert.equal(f.layer.hasPendingOpticalPose(), false);
  assert.equal(f.context.prevModelMatrix[12], -9999, 'Raster history deliberately uses an eye-relative transform');
  f.origin({ x: 1e12 + 16, y: 0, z: 0 });
  const next = f.layer.createOpticalGeometrySnapshot({ generation: 2 });
  assert.equal(next.previousValid, true);
  assert.deepEqual(previous(next), [-14, 0, 0, -13, 0, 0, -14, 1, 0]);
  next.discard(); assert.equal(f.layer.hasPendingOpticalPose(), false);
  const retry = f.layer.createOpticalGeometrySnapshot({ generation: 2 });
  assert.deepEqual(previous(retry), previous(next)); retry.discard();
  f.layer.prepareOpticalGeometry({ enabled: false }); assert.equal(f.context.creates, 1);
});

test('reset/Off invalidate pending snapshots and require a fresh enabled model/origin update', () => {
  const f = fixture(); f.layer.prepareOpticalGeometry({ enabled: true }); f.origin();
  const first = f.layer.createOpticalGeometrySnapshot({ generation: 1 });
  f.layer.resetMotionCorrespondence(); assert.equal(f.layer.hasPendingOpticalPose(), false);
  assert.throws(() => first.discard(), /stale/);
  assert.throws(() => f.layer.createOpticalGeometrySnapshot({ generation: 1 }), /Update/);
  f.origin(); const next = f.layer.createOpticalGeometrySnapshot({ generation: 1 });
  f.layer.prepareOpticalGeometry({ enabled: false }); assert.throws(() => next.discard(), /stale/);
  f.layer.prepareOpticalGeometry({ enabled: true });
  assert.throws(() => f.layer.createOpticalGeometrySnapshot({ generation: 1 }), /Update/);
});

test('actual host presentation commits ray-owned poses without raster draws, never generated or failed frames', () => {
  const start = app.indexOf('  try{presentTiming = window.EnginePresenter.presentFrame(');
  const finish = app.indexOf('  // Commit presented motion state', start);
  assert.ok(start > 0 && finish > start);
  for (const [skipSceneRender, pending, characterDraw, failure] of [[false, true, null, false], [true, true, null, false],
    [false, false, null, false], [false, false, {}, false], [false, true, null, true]]) {
    let commits = 0, discards = 0;
    const context = { window: { EnginePresenter: { presentFrame() { if (failure) throw Error('submission failed'); return {}; } } },
      rhi: {}, framePacket: { render: {} }, graphicsCompare: false, enableStereo: false, renderWidth: 100, renderHeight: 100,
      framePerf: null, timeMs: 1, skipSceneRender, characterDraw, opticalGame: null, opticalActive: false,
      characterLayer: { hasPendingOpticalPose: () => pending, commitPresentedPose() { commits++; }, discardOpticalGeometrySnapshot() { discards++; } } };
    const execute = () => vm.runInNewContext(`(() => { ${app.slice(start, finish)} })()`, context);
    if (failure) assert.throws(execute, /submission failed/); else execute();
    assert.equal(commits, !failure && !skipSceneRender && (pending || !!characterDraw) ? 1 : 0);
    assert.equal(discards, failure ? 1 : 0);
  }
});
