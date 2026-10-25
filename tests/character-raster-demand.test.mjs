import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const identity = () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

function motionFixture() {
  let visible = true;
  const window = { EngineVisibility: { boundsVisible: () => visible } };
  vm.runInNewContext(source('engine/game/motion-history.js'), { window });
  const positions = new Float32Array([0, 0, 0]);
  const model = identity();
  const motion = window.EngineMotionHistory.createCharacterViewMotion({
    getModelMatrix: () => model, getPositions: () => positions,
    getPrevPositions: () => positions, getNormals: () => positions,
    getUvs: () => positions, getIndexCount: () => 3,
    getBounds: () => ({ min: [0,0,0], max: [0,0,0] }),
    buildViewProj: out => out.set(identity()),
  });
  const draw = id => motion.createViewDrawState({ viewId: id, camPos: {x:0,y:0,z:0}, width:100, height:100 });
  return { motion, draw, setVisible: value => { visible = value; } };
}

test('culled view invalidates only its presented matrix on accepted commit and resets re-entry motion', () => {
  const f = motionFixture();
  for (const id of ['left', 'right']) f.motion.notePresentedView(f.draw(id));
  f.motion.commitPresentedViews();
  assert.equal(f.draw('left').motionValid, true);
  f.setVisible(false);
  const left = f.draw('left');
  assert.equal(left.rasterVisible, false);
  f.motion.noteCulledView(left);
  assert.equal(f.motion.getViewMotion('left').valid, true, 'not changed before acceptance');
  f.setVisible(true);
  f.motion.notePresentedView(f.draw('right'));
  const last = f.motion.commitPresentedViews();
  assert.equal(last.id, 'right');
  assert.equal(f.draw('left').motionValid, false);
  assert.equal(f.draw('right').motionValid, true);
  f.motion.notePresentedView(f.draw('left'));
  f.motion.commitPresentedViews();
  assert.equal(f.draw('left').motionValid, true);
});

test('all-culled accepted frame returns no fake presented matrices; rejected frame reset clears queued culls', () => {
  const f = motionFixture();
  f.motion.notePresentedView(f.draw('mono')); f.motion.commitPresentedViews();
  f.motion.noteCulledView(f.draw('mono'));
  assert.equal(f.motion.commitPresentedViews(), null);
  assert.equal(f.motion.getViewMotion('mono'), undefined);
  f.motion.noteCulledView(f.draw('mono'));
  f.motion.resetMotionCorrespondence();
  assert.equal(f.motion.commitPresentedViews(), null);
  assert.equal(f.draw('mono').motionValid, false);
});

function presentFixture(states = [false]) {
  const window = {};
  vm.runInNewContext(source('env/browser/presenter.js'), { window, performance: { now: () => 0 } });
  const calls = [];
  const mesh = new Float32Array([1,2,3]);
  const scene = { characterMesh: mesh };
  const packet = { render: { baseFrame: {}, scene,
    views: states.map((visible, i) => ({viewId:String(i), visible, width:100,height:100})),
    characterDraw: {
      createForView: view => ({ state: { rasterVisible:view.visible, viewId:view.viewId }, lighting:{} }),
      notePresentedView: state => calls.push('presented:' + state.viewId),
      noteCulledView: state => calls.push('culled:' + state.viewId),
    },
  } };
  const rhi = {
    beginFrame() {}, setScene(value) { assert.equal(value, scene); assert.equal(value.characterMesh, mesh); calls.push('scene'); },
    drawView: view => calls.push('world:' + view.viewId),
    drawCharacter: state => calls.push('surface:' + state.viewId),
    finishView: () => calls.push('finish'), endFrame: () => calls.push('submit'),
  };
  return { window, rhi, packet, calls, run(options = {}) {
    return window.EnginePresenter.presentFrame(rhi, packet, { enableStereo:states.length > 1, measureCpu:true, ...options });
  } };
}

test('offscreen raster skips RHI upload/draw only; world mesh and view output remain active', () => {
  const f = presentFixture();
  const stats = f.run();
  assert.deepEqual(f.calls, ['scene','world:0','culled:0','finish','submit']);
  assert.equal(stats.character.culledViews, 1);
  assert.equal(stats.character.rasterViews, 0);
});

test('stereo visibility is per eye and unknown visibility fails open', () => {
  const f = presentFixture([false, true, undefined]);
  const stats = f.run();
  assert.deepEqual(f.calls, ['scene','world:0','culled:0','finish','world:1','surface:1','presented:1','finish',
    'world:2','surface:2','presented:2','finish','submit']);
  assert.equal(stats.character.culledViews, 1);
  assert.equal(stats.character.rasterViews, 2);
});

test('projected shadows keep an offscreen caster raster path alive; skipped scene never changes demand history', () => {
  for (const shadow of [{opacity:.5}, [{opacity:0}, {opacity:.2}]]) {
    const f = presentFixture();
    f.packet.render.characterDraw.shadow = shadow;
    f.run();
    assert.ok(f.calls.includes('surface:0'));
    assert.ok(!f.calls.includes('culled:0'));
  }
  const f = presentFixture(); f.packet.render.skipSceneRender = true;
  f.run(); assert.deepEqual(f.calls, ['submit']);
});

test('diagnostic demand counters count admitted views, not milliseconds or inferred GPU draws', () => {
  const f = presentFixture(); const perf = f.window.EngineFramePerf.createFramePerfSession();
  perf.noteCpuFrame({characterPresent:{rasterViews:2,culledViews:1}}, 1);
  perf.noteCpuFrame({characterPresent:{rasterViews:-1,culledViews:NaN}}, 2);
  const snapshot = perf.snapshot();
  assert.equal(snapshot.characterRasterViews, 2);
  assert.equal(snapshot.characterCullViews, 1);
});
