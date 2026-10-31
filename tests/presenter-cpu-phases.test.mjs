import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function fixture({measured = true, stereo = false, skip = false} = {}) {
  let clock = 0, reads = 0;
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), {
    window, performance: {now() { reads++; if (!measured) throw Error('Unexpected timer'); return clock; }},
  });
  const order = [];
  const stage = (name, ms) => () => { order.push(name); clock += ms; };
  const rhi = {
    beginFrame: stage('begin', 1), setScene: stage('scene', 2),
    drawView: stage('draw', 3), finishView: stage('finishView', 4), endFrame: stage('end', 5),
  };
  const packet = {render: {baseFrame: {}, scene: {}, views: stereo ? [{}, {}] : [{}], skipSceneRender: skip}};
  const result = window.EnginePresenter.presentFrame(rhi, packet, {measureCpu: measured, enableStereo: stereo});
  return {window, result, reads, order, packet};
}

test('present CPU phases partition actual mono and stereo calls without changing order', () => {
  for (const stereo of [false, true]) {
    const f = fixture({stereo});
    assert.equal(f.packet.render.baseFrame.characterMappedUploadAllowed,!stereo);
    assert.equal(f.packet.render.baseFrame.primaryViewCount,stereo ? 2 : 1);
    assert.deepEqual({...f.result.phases}, {
      begin: 1, 'scene-upload': 2, views: stereo ? 14 : 7, 'finish-submit': 5,
    });
    assert.equal(f.result.encodeSubmitMs, Object.values(f.result.phases).reduce((a, b) => a + b, 0));
    assert.deepEqual(f.order, stereo
      ? ['begin', 'scene', 'draw', 'finishView', 'draw', 'finishView', 'end']
      : ['begin', 'scene', 'draw', 'finishView', 'end']);
    assert.equal(f.reads, 5);
  }
});

test('unmeasured rendering does not read clocks; skipped frames do not upload or draw', () => {
  const ordinary = fixture({measured: false});
  assert.equal(ordinary.result, null);
  assert.equal(ordinary.reads, 0);
  const skipped = fixture({skip: true});
  assert.equal(skipped.packet.render.baseFrame.primaryViewCount,0);
  assert.deepEqual(skipped.order, ['begin', 'end']);
  assert.deepEqual({...skipped.result.phases}, {begin: 1, views: 0, 'finish-submit': 5});
  assert.equal(skipped.result.encodeSubmitMs, 6);
});

test('graphics comparison disables mapped uploads before either view is encoded',()=>{
  const {window}=fixture();let admitted,draws=0,count;
  const packet={render:{baseFrame:{},scene:{},views:[{}]}};
  const rhi={beginFrame(frame){admitted=frame.characterMappedUploadAllowed;count=frame.primaryViewCount;},setScene(){},
    drawView(){assert.equal(admitted,false);draws++;},endFrame(){}};
  window.EnginePresenter.presentFrame(rhi,packet,{graphicsCompare:{state:{enabled:true},
    makeViews:()=>[{view:{},frameSide:'left'},{view:{},frameSide:'right'}],apply:frame=>frame}});
  assert.equal(draws,2);
  assert.equal(count,2);
});

test('phase statistics are bounded, finite and only expose the known CPU phase inventory', () => {
  const {window} = fixture();
  const perf = window.EngineFramePerf.createFramePerfSession({capacity: 8});
  for (let i = 0; i < 20; i++) {
    perf.noteCpuFrame({presentMs: 10, presentPhases: {begin: i, views: 3, 'scene-upload': NaN,
      'finish-submit': -1, injected: 1}}, i + 1);
  }
  const snapshot = perf.snapshot();
  assert.equal(snapshot.cpuPresent.median, 10);
  assert.equal(snapshot.cpuPresentPhases.begin.count, 8);
  assert.equal(snapshot.cpuPresentPhases.begin.median, 15.5);
  assert.equal(snapshot.cpuPresentPhases.views.median, 3);
  assert.deepEqual(Object.keys(snapshot.cpuPresentPhases), ['begin', 'views']);
  assert.match(perf.formatPanel(snapshot), /CPU present views ms/);
  assert.doesNotMatch(perf.formatPanel(snapshot), /injected|CPU present scene-upload/);
  perf.noteCpuFrame({presentPhases: {begin: 0, 'finish-submit': 1}}, 21);
  assert.equal(perf.snapshot().cpuPresentPhases.views, undefined);
  const old = window.EngineFramePerf.createFramePerfSession();
  old.noteCpuFrame({presentMs: 1}, 1);
  assert.equal(Object.keys(old.snapshot().cpuPresentPhases).length, 0);
});

test('character subsets measure per-eye preparation, encode and history inside views only', () => {
  for (const measured of [true, false]) for (const stereo of [true, false]) {
    let clock = 0;
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), {
      window, performance: {now() { assert.equal(measured, true); return clock; }},
    });
    const order = [];
    const render = {baseFrame: {}, scene: {}, views: stereo ? [{viewId: 'l'}, {viewId: 'r'}] : [{}],
      characterDraw: {
        createForView(view) { order.push(`prepare:${view.viewId}`); clock += 2; return {state: {}, lighting: {}}; },
        notePresentedView() { order.push('history'); clock += 3; },
      }};
    const rhi = {beginFrame() {}, setScene() {}, drawView() {}, finishView() {}, endFrame() {},
      drawCharacter() { order.push('encode'); clock += 5; }};
    const result = window.EnginePresenter.presentFrame(rhi, {render}, {measureCpu: measured, enableStereo: stereo});
    if (measured) {
      const eyes = stereo ? 2 : 1;
      assert.deepEqual({...result.character}, {prepare: 2 * eyes, encode: 5 * eyes, history: 3 * eyes,
        rasterViews: eyes, culledViews: 0});
      assert.equal(result.phases.views, 10 * eyes);
      assert.equal(result.encodeSubmitMs, 10 * eyes);
    } else assert.equal(result, null);
    assert.equal(order.length, stereo ? 6 : 3);
  }
});

test('character present statistics reject invalid samples, bound rings and reset without changing totals', () => {
  const {window} = fixture();
  const perf = window.EngineFramePerf.createFramePerfSession({capacity: 8});
  for (let i = 0; i < 20; i++) perf.noteCpuFrame({presentMs: 10,
    characterPresent: {prepare: i, encode: 3, history: 0, unknown: 9}}, i + 1);
  perf.noteCpuFrame({characterPresent: {prepare: NaN, encode: -1, history: Infinity}}, 21);
  const snapshot = perf.snapshot();
  assert.equal(snapshot.cpuPresent.median, 10);
  assert.equal(snapshot.cpuCharacterPresent.prepare.median, 15.5);
  assert.equal(snapshot.cpuCharacterPresent.encode.count, 8);
  assert.equal(snapshot.cpuCharacterPresent.unknown, undefined);
  assert.match(perf.formatPanel(snapshot), /CPU character present encode subset ms/);
  perf.resetCharacterPhases();
  assert.equal(Object.keys(perf.snapshot().cpuCharacterPresent).length, 0);
});
