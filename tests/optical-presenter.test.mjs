import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const window = {};
vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), { window });
function fixture() {
  const calls = [], optical = {}, packet = { render: { baseFrame: { characterInRayScene: true },
    characterInRayScene: true, opticalFrame: optical, views: [{}], scene: {} } };
  const rhi = { beginFrame(frame) { assert.equal(frame.opticalFrameRequested, true); calls.push('begin'); },
    setScene() { calls.push('scene'); }, stageOpticalFrame(value) { assert.equal(value, optical); calls.push('optical'); },
    drawView() { calls.push('view'); }, drawCharacter() { assert.fail('Late raster'); },
    finishView() { calls.push('finish'); }, endFrame() { calls.push('submit'); } };
  return { rhi, calls, packet };
}
test('presenter stages optical correspondence after actual scene/refit publication and before the exclusive view', () => {
  const f = fixture(); window.EnginePresenter.presentFrame(f.rhi, f.packet);
  assert.deepEqual(f.calls, ['begin', 'scene', 'optical', 'view', 'finish', 'submit']);
  assert.equal(f.packet.render.baseFrame.rasterCharacterPending, false);
});
test('stereo/compare/rigid/generated or raster conflicts reject before beginning any RHI work', () => {
  for (const change of [f => { f.packet.render.skipSceneRender = true; }, f => { f.packet.render.scene = null; },
    f => { f.packet.render.characterInRayScene = false; f.packet.render.characterDraw = {}; },
    f => { f.packet.render.rigidDraw = {}; }, f => { delete f.rhi.stageOpticalFrame; }]) {
    const f = fixture(); change(f); assert.throws(() => window.EnginePresenter.presentFrame(f.rhi, f.packet), /exclusive/);
    assert.deepEqual(f.calls, []);
  }
  for (const options of [{ enableStereo: true }, { graphicsCompare: { state: { enabled: true } } }]) {
    const f = fixture(); assert.throws(() => window.EnginePresenter.presentFrame(f.rhi, f.packet, options), /exclusive/);
    assert.deepEqual(f.calls, []);
  }
});
test('failed optical stage or dispatch abandons the RHI frame and preserves the original error', () => {
  for (const method of ['beginFrame', 'stageOpticalFrame', 'drawView', 'endFrame']) {
    const f = fixture(), error = Error(method); f.rhi[method] = () => { throw error; };
    f.rhi.abortFrame = () => { f.calls.push('abort'); };
    assert.throws(() => window.EnginePresenter.presentFrame(f.rhi, f.packet), value => value === error);
    assert.equal(f.calls.at(-1), 'abort');
  }
});
