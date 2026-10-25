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
  return {window, result, reads, order};
}

test('present CPU phases partition actual mono and stereo calls without changing order', () => {
  for (const stereo of [false, true]) {
    const f = fixture({stereo});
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
  assert.deepEqual(skipped.order, ['begin', 'end']);
  assert.deepEqual({...skipped.result.phases}, {begin: 1, views: 0, 'finish-submit': 5});
  assert.equal(skipped.result.encodeSubmitMs, 6);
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
