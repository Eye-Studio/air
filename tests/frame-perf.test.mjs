import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../env/browser/presenter.js', import.meta.url), 'utf8');

function loadPresenter(performance = { now: () => 0, timeOrigin: 1000 }) {
  const window = {};
  vm.runInNewContext(source, {
    window, URLSearchParams, document: { visibilityState: 'visible' }, performance, Date,
    setTimeout: () => 0, clearTimeout: () => {},
  });
  return window.EngineFramePerf;
}

test('frameCadenceOptIn requires framePerf and explicit frameCadence', () => {
  const api = loadPresenter();
  assert.equal(api.frameCadenceOptIn(''), false);
  assert.equal(api.frameCadenceOptIn('?framePerf=1'), false);
  assert.equal(api.frameCadenceOptIn('?frameCadence=1'), false);
  assert.equal(api.frameCadenceOptIn('?framePerf=1&frameCadence=1'), true);
});

test('cadence sampler distinguishes RAF timestamp interval from request delay', () => {
  const api = loadPresenter({ now: () => 5000, timeOrigin: 0 });
  const sampler = api.createCadenceSampler(8);
  sampler.noteRequest(4000);
  sampler.noteCallback({ rafTimeMs: 16, wallNowMs: 4010, visibilityState: 'visible', documentFocused: true });
  let summary = sampler.summarize();
  assert.equal(summary.sampleCount, 1);
  assert.equal(summary.unfocusedCallbacks, 0);
  assert.equal(summary.requestDelay.count, 1);
  assert.equal(summary.requestDelay.median, 10);
  sampler.noteRequest(4010);
  sampler.noteCallback({ rafTimeMs: 32.4, wallNowMs: 4026.2, visibilityState: 'visible', documentFocused: false });
  assert.equal(sampler.summarize().sampleCount, 2);
  assert.equal(sampler.summarize().unfocusedCallbacks, 1);
  assert.ok(sampler.summarize().rafTsInterval.median > 16 && sampler.summarize().rafTsInterval.median < 17);
  sampler.noteLongTask(50);
  sampler.noteRequest(4030);
  sampler.noteCallback({ rafTimeMs: 49, wallNowMs: 4040, visibilityState: 'hidden', documentFocused: false });
  assert.equal(summary.hiddenCallbacks, 0);
  assert.equal(sampler.summarize().hiddenCallbacks, 1);
  assert.equal(sampler.summarize().longTaskMs.median, 50);
});

test('cadence timer heartbeat advances independently of RAF callbacks', () => {
  const api = loadPresenter();
  let now = 0;
  const queued = [];
  const perf = { now: () => now, timeOrigin: 0 };
  const window = {};
  vm.runInNewContext(source, {
    window, URLSearchParams, document: { visibilityState: 'visible' }, performance: perf, Date,
    setTimeout(fn, delay) {
      const runAt = now + delay;
      queued.push({ fn, runAt });
      return queued.length;
    },
    clearTimeout() {},
  });
  const sampler = window.EngineFramePerf.createCadenceSampler(8);
  const heartbeat = window.EngineFramePerf.createCadenceTimerHeartbeat({
    periodMs: 250,
    perfNow: () => now,
    setTimeout(fn, delay) {
      const runAt = now + delay;
      queued.push({ fn, runAt });
      return queued.length;
    },
    clearTimeout() {},
    onTick: ({ nowMs, latenessMs }) => sampler.noteTimerTick(nowMs, latenessMs),
  });
  heartbeat.start(250);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].runAt, 250);
  assert.equal(sampler.summarize().timerLateness.count, 0);
  now = 260;
  queued.shift().fn();
  assert.equal(sampler.summarize().timerLateness.median, 10);
  now = 270;
  sampler.noteCallback({ rafTimeMs: 1, wallNowMs: 100, visibilityState: 'visible', documentFocused: true });
  now = 530;
  queued.shift().fn();
  assert.equal(sampler.summarize().timerLateness.count, 2);
  assert.equal(sampler.summarize().timerVsRafWall.median, 430);
});

test('cadence timer heartbeat clears pending timeout on dispose', () => {
  const api = loadPresenter();
  let cleared = 0;
  const heartbeat = api.createCadenceTimerHeartbeat({
    periodMs: 250,
    perfNow: () => 0,
    setTimeout: () => 42,
    clearTimeout: () => { cleared += 1; },
    onTick() {},
  });
  heartbeat.start(250);
  heartbeat.dispose();
  assert.equal(cleared, 1);
  assert.equal(heartbeat.disposed, true);
});

test('framePerf session cadence is off unless cadenceAttribution and wires RAF timestamp', () => {
  const api = loadPresenter({ now: () => 100, timeOrigin: 0 });
  const plain = api.createFramePerfSession({ capacity: 8 });
  plain.noteRaf(100, { visibilityState: 'visible', hasFocus: () => true }, 90);
  assert.equal(plain.snapshot().cadence, null);

  let now = 0;
  const ticks = [];
  const perf = loadPresenter({
    now: () => { now += 1; return now; },
    timeOrigin: 0,
  });
  const cadence = perf.createFramePerfSession({
    capacity: 8,
    cadenceAttribution: true,
    panelIntervalMs: 0,
    cadenceTimerPeriodMs: 10,
    perfNow: () => now,
    setTimeout(fn) { ticks.push(fn); return ticks.length; },
    clearTimeout() {},
  });
  cadence.noteRafRequest(1);
  cadence.noteRaf(12, { visibilityState: 'visible', hasFocus: () => true }, 10);
  const snap = cadence.snapshot();
  assert.equal(snap.cadence?.enabled, true);
  assert.equal(snap.cadence.sampleCount, 1);
  assert.equal(snap.cadence.requestDelay.median, 11);
  assert.equal(ticks.length, 1);
  now = 50;
  ticks.shift()();
  assert.ok(cadence.snapshot().cadence.timerLateness.count >= 1);
  cadence.dispose();
  assert.equal(cadence.snapshot().cadence.enabled, true);
});

test('cadence request delay is wrong when next RAF is requested before callback attribution', () => {
  const api = loadPresenter({ now: () => 0, timeOrigin: 0 });
  const sampler = api.createCadenceSampler(8);
  sampler.noteRequest(4000);
  sampler.noteRequest(4010);
  sampler.noteCallback({
    rafTimeMs: 16,
    wallNowMs: 4010,
    visibilityState: 'visible',
    documentFocused: true,
  });
  assert.equal(sampler.summarize().requestDelay.median, 0);
});

test('host RAF callback attributes cadence before rescheduling next request', () => {
  const api = loadPresenter({ now: () => 0, timeOrigin: 0 });
  const doc = { visibilityState: 'visible', hasFocus: () => true };
  const session = api.createFramePerfSession({
    capacity: 8,
    cadenceAttribution: true,
    panelIntervalMs: 0,
    cadenceTimerPeriodMs: 0,
  });
  const cadence = api.mirrorHostRafCallbackOrder(session, {
    doc,
    priorRequestWallMs: 900,
    callbackWallMs: 1010,
    rafTimeMs: 16,
    nextRequestWallMs: 1010,
  });
  assert.equal(cadence.sampleCount, 1);
  assert.equal(cadence.requestDelay.median, 110);
  session.noteRafRequest(2020);
  assert.equal(session.snapshot(doc).cadence.sampleCount, 1);
});

test('app schedules RAF attribution in callback before render reschedule', () => {
  const appSource = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const scheduleBlock = appSource.match(/function scheduleSceneFrame\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(scheduleBlock);
  assert.match(scheduleBlock, /noteRaf\([^)]*\)[\s\S]*render\(time\)/);
  const renderHead = appSource.match(/function render\(timeMs\) \{[\s\S]*?if \(!rhi\)/)?.[0];
  assert.ok(renderHead);
  assert.doesNotMatch(renderHead, /\bnoteRaf\b/);
});