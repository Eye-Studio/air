import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const window = {};
vm.runInNewContext(readFileSync(new URL('../rhi/frame-demand.js', import.meta.url), 'utf8'), {window});
const {shouldPresent} = window.EngineFrameDemand;
const flags = {visible: true, focused: true};

test('focused visible, stereo and QA presentation never gain a background cap', () => {
  for (const patch of [{}, {visible: false, focused: false, immersive: true},
    {visible: false, focused: false, qa: true}]) {
    for (let now = 16; now <= 160; now += 16) {
      assert.equal(shouldPresent({now, lastPresented: now - 1, ...flags, ...patch}), true);
    }
  }
});

test('visible background and hidden frames have distinct budgets and resume immediately', () => {
  for (const [visible, interval] of [[true, 200], [false, 1000]]) {
    const input = {visible, focused: false, lastPresented: 1000};
    assert.equal(shouldPresent({...input, now: 1000 + interval - 0.01}), false);
    assert.equal(shouldPresent({...input, now: 1000 + interval}), true);
    assert.equal(shouldPresent({...input, now: 1001, visible: true, focused: true}), true);
    assert.equal(shouldPresent({...input, now: 1001, lastPresented: 0}), true);
    assert.equal(shouldPresent({...input, now: 999}), true, 'clock rewind must not wedge demand');
    assert.equal(input.lastPresented, 1000, 'caller owns actual successful presentation time');
  }
});

test('a high-frequency simulation loop does not accumulate background render debt', () => {
  for (const [visible, maxFrames] of [[true, 20], [false, 4]]) {
    let lastPresented = 0, renders = 0, simulated = 0;
    for (let now = 16; now <= 4000; now += 16) {
      simulated++;
      if (shouldPresent({now, lastPresented, visible, focused: false})) {
        renders++; lastPresented = now;
      }
    }
    assert.equal(simulated, 250);
    assert.ok(renders <= maxFrames && renders > 0);
    assert.equal(shouldPresent({now: 4001, lastPresented, ...flags}), true);
  }
});

test('malformed flags/timestamps fail instead of silently freezing presentation', () => {
  for (const patch of [{now: NaN}, {now: Infinity}, {now: -1}, {lastPresented: -1},
    {lastPresented: undefined}, {visible: undefined}, {focused: null}, {immersive: 1}, {qa: 'false'}]) {
    assert.throws(() => shouldPresent({now: 10, lastPresented: 1, ...flags, ...patch}), /Frame demand/);
  }
});

test('actual host gate follows simulation/audio/pose/HUD but precedes GPU packets and history', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('if (!window.EngineFrameDemand.shouldPresent');
  const end = app.indexOf('// ====', start);
  assert.ok(start > 0 && end > start);
  for (const before of ['rocketWorld?.advance(timeMs)', 'window.EngineFramePacket.flushAudio(framePacket, audioLayer)',
    'characterLayer.update(characterDt', 'renderClockHud(clockHud, simulationDate, timeScale)']) {
    assert.ok(app.indexOf(before) < start && app.indexOf(before) >= 0, before);
  }
  for (const after of ['characterLayer.buildShadowBvh()', 'rocketWorld?.captureFrame()', 'forestWorld?.captureFrame()',
    'window.EnginePresenter.presentFrame(rhi, framePacket', 'characterLayer.commitPresentedPose()', 'motionHistory?.commit(key,']) {
    assert.ok(app.indexOf(after) > end, after);
  }
  for (const focused of [true, false]) {
    let reached = 0, skipped = 0;
    vm.runInNewContext(`(function(){${app.slice(start, end)} reached();})();`, {
      window, timeMs: 1001, lastPresentTimeMs: 1000, document: {visibilityState: 'visible', hasFocus: () => focused},
      showCharacterLayer:false,characterLayer:null,opticalActive:false,
      enableStereo: false, precisionQA: false, performance: {now: () => 1},
      framePerf: {noteBackgroundSkip() {skipped++;}}, reached() {reached++;},
    });
    assert.equal(reached, focused ? 1 : 0);
    assert.equal(skipped, focused ? 0 : 1);
  }
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('rhi/frame-demand.js') < html.indexOf('env/browser/app.js'));
  const presented = app.indexOf('window.EnginePresenter.presentFrame(rhi, framePacket');
  const timestamp = app.indexOf('lastPresentTimeMs = timeMs;');
  assert.ok(timestamp > presented && timestamp < app.indexOf('catch(error)', presented),
    'failed uploads must not consume the next background presentation budget');
});

test('background skips are not reported as rendered or frame-generated scenes', () => {
  const context = {window: {}};
  vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8'), context);
  const session = context.window.EngineFramePerf.createFramePerfSession();
  session.noteBackgroundSkip(1);
  session.noteBackgroundSkip(2);
  const state = session.snapshot();
  assert.equal(state.backgroundSkipCount, 2);
  assert.equal(state.cpuFrameCount, 0);
  assert.equal(state.sceneFrameCount, 0);
  assert.equal(state.fgSkipCount, 0);
  assert.match(session.formatPanel(state), /backgroundSkip=2/);
});
