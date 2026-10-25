import test from 'node:test';
import assert from 'node:assert/strict';
import {createRocketFlightSession} from '../engine/game/rocket-flight-session.mjs';

function fakeRuntime({step = 1 / 120, failAdvanceAfter = Infinity, failSnapshot = false} = {}) {
  let timeSeconds = 0;
  let accumulator = 0;
  let disposed = 0;
  let advances = [];
  let fault = null;
  let snapshotCalls = 0;

  function alive() {
    if (disposed) throw Error('runtime disposed');
    if (fault) throw Error(`runtime faulted: ${fault.message}`);
  }

  function frame() {
    return {timeSeconds, marker: timeSeconds};
  }

  return {
    advances,
    get disposals() {
      return disposed;
    },
    failNextAdvance(message = 'solver failure') {
      fault = null;
      this._pendingFail = message;
    },
    advance(seconds, controls) {
      alive();
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 0.25) {
        throw RangeError('Rocket frame requires0..0.25 seconds');
      }
      advances.push({seconds, controls: structuredClone(controls)});
      if (this._pendingFail) {
        const error = Error(this._pendingFail);
        fault = error;
        this._pendingFail = null;
        throw error;
      }
      if (advances.length > failAdvanceAfter) {
        fault = Error('solver failure');
        throw fault;
      }
      const count = Math.floor((accumulator + seconds + 1e-12) / step);
      timeSeconds += count * step;
      accumulator = Math.max(0, accumulator + seconds - count * step);
      return structuredClone(frame());
    },
    snapshot() {
      snapshotCalls++;
      if (failSnapshot && snapshotCalls === 1) throw Error('bad initial snapshot');
      alive();
      return structuredClone(frame());
    },
    dispose() {
      disposed++;
    },
  };
}

function create(options = {}) {
  const runtime = fakeRuntime(options.runtime);
  const advances = [];
  const session = createRocketFlightSession({
    runtime,
    onAdvance: options.onAdvance === undefined
      ? ({dt, frame}) => advances.push({dt, timeSeconds: frame.timeSeconds})
      : options.onAdvance,
  });
  return {runtime, session, advances};
}

test('initially paused; snapshot owns controls and runtime frame', () => {
  const {session, runtime} = create({onAdvance: null});
  const snap = session.snapshot();
  assert.equal(snap.running, false);
  assert.equal(snap.pausedReason, null);
  assert.deepEqual(snap.controls, {pitch: 0, yaw: 0, throttle: 0});
  assert.equal(snap.frame.timeSeconds, 0);
  snap.controls.throttle = 1;
  snap.frame.timeSeconds = 99;
  assert.equal(session.snapshot().controls.throttle, 0);
  assert.equal(session.snapshot().frame.timeSeconds, 0);
  session.dispose();
  assert.equal(runtime.disposals, 1);
});

test('strict controls validate all channels before mutation', () => {
  const {session} = create({onAdvance: null});
  session.setControls({pitch: 0.5, yaw: -0.25, throttle: 0.75});
  assert.throws(() => session.setControls({pitch: 2, yaw: 0, throttle: 0}), /pitch/);
  assert.deepEqual(session.snapshot().controls, {pitch: 0.5, yaw: -0.25, throttle: 0.75});
  assert.throws(() => session.setControls({pitch: 0, yaw: -2, throttle: 0}), /yaw/);
  assert.throws(() => session.setControls({pitch: 0, yaw: 0, throttle: 1.1}), /throttle/);
  assert.throws(() => session.setControls({pitch: NaN, yaw: 0, throttle: 0}), /pitch/);
  assert.throws(() => session.setControls({pitch: 0, yaw: 0, throttle: '1'}), /throttle/);
  assert.deepEqual(session.snapshot().controls, {pitch: 0.5, yaw: -0.25, throttle: 0.75});
  session.cutoff();
  assert.deepEqual(session.snapshot().controls, {pitch: 0.5, yaw: -0.25, throttle: 0});
  session.dispose();
});

test('fixed timing advances only while running; resume never catches hidden time', () => {
  const {session, runtime, advances} = create();
  session.setControls({pitch: 0, yaw: 0, throttle: 1});
  session.tick(1000);
  assert.equal(runtime.advances.length, 0);
  assert.equal(session.snapshot().frame.timeSeconds, 0);

  session.setRunning(true);
  session.tick(2000); // first frame after resume: dt=0
  assert.equal(runtime.advances.length, 1);
  assert.equal(runtime.advances[0].seconds, 0);
  assert.equal(advances.length, 0); // zero physical elapsed: no callback

  session.tick(2100); // 100ms
  assert.equal(runtime.advances.at(-1).seconds, 0.1);
  assert.equal(session.snapshot().frame.timeSeconds, 1 / 120 * 12);
  assert.ok(advances.length >= 1);
  assert.equal(advances.at(-1).dt, 1 / 120 * 12);

  // Pause for a long wall gap without advancing flight, then resume.
  session.setRunning(false);
  session.tick(5000);
  assert.equal(runtime.advances.length, 2);
  session.setRunning(true);
  session.tick(8000); // dt=0 after timestamp reset; no catch-up of 3s idle
  assert.equal(runtime.advances.at(-1).seconds, 0);
  assert.equal(session.snapshot().frame.timeSeconds, 1 / 120 * 12);
  session.tick(8100);
  assert.equal(runtime.advances.at(-1).seconds, 0.1);
  session.dispose();
});

test('frame gap >250ms pauses as stalled without clamping or catch-up', () => {
  const {session, runtime, advances} = create();
  session.setRunning(true);
  session.tick(0);
  session.tick(100);
  const time = session.snapshot().frame.timeSeconds;
  const advanceCount = runtime.advances.length;
  const callbackCount = advances.length;

  const out = session.tick(100 + 251);
  assert.equal(out.running, false);
  assert.equal(out.pausedReason, 'stalled');
  assert.equal(out.frame.timeSeconds, time);
  assert.equal(runtime.advances.length, advanceCount);
  assert.equal(advances.length, callbackCount);

  // Resume still starts fresh; stalled gap is not applied later.
  session.setRunning(true);
  session.tick(1000);
  assert.equal(runtime.advances.at(-1).seconds, 0);
  assert.equal(session.snapshot().frame.timeSeconds, time);
  session.dispose();
});

test('inactive clears controls and pauses without advancing', () => {
  const {session, runtime} = create({onAdvance: null});
  session.setControls({pitch: 1, yaw: -1, throttle: 1});
  session.setRunning(true);
  session.tick(0);
  const time = session.snapshot().frame.timeSeconds;
  const count = runtime.advances.length;

  const out = session.tick(50, {active: false});
  assert.equal(out.running, false);
  assert.equal(out.pausedReason, 'inactive');
  assert.deepEqual(out.controls, {pitch: 0, yaw: 0, throttle: 0});
  assert.equal(out.frame.timeSeconds, time);
  assert.equal(runtime.advances.length, count);
  session.dispose();
});

test('monotonic observation survives pause resets and active is strictly boolean',()=>{
  const {session}=create();session.tick(500);
  session.setRunning(true);const before=session.snapshot();
  assert.throws(()=>session.tick(499),/backwards/);
  assert.deepEqual(session.snapshot(),before);
  assert.throws(()=>session.tick(501,{active:'yes'}),/boolean/);
  assert.deepEqual(session.snapshot(),before);
  session.dispose();
});

test('manualStep pauses, splits into <=4 chunks of <=0.25, exact total', () => {
  const {session, runtime, advances} = create();
  session.setControls({pitch: 0, yaw: 0, throttle: 1});
  session.setRunning(true);
  session.tick(0);

  const out = session.manualStep(1);
  assert.equal(out.running, false);
  assert.equal(out.pausedReason, 'manual');
  const manual = runtime.advances.slice(-4);
  assert.equal(manual.length, 4);
  assert.deepEqual(manual.map((a) => a.seconds), [0.25, 0.25, 0.25, 0.25]);
  assert.equal(manual.reduce((s, a) => s + a.seconds, 0), 1);
  assert.equal(out.frame.timeSeconds, 1);
  const physical = advances.filter((a) => a.timeSeconds > 0);
  assert.ok(physical.every((a) => a.dt > 0));
  assert.equal(physical.reduce((s, a) => s + a.dt, 0), 1);

  runtime.advances.length = 0;
  session.manualStep(0.3);
  assert.equal(runtime.advances.length, 2);
  assert.ok(runtime.advances.every((a) => a.seconds > 0 && a.seconds <= 0.25));
  assert.equal(runtime.advances.reduce((s, a) => s + a.seconds, 0), 0.3);

  assert.throws(() => session.manualStep(1.01), /0\.\.1/);
  assert.throws(() => session.manualStep(-0.1), /0\.\.1/);
  session.dispose();
});

test('onAdvance reports actual physical elapsed, not wall request; skips zero', () => {
  const seen = [];
  const {session, runtime} = create({
    onAdvance: ({dt, frame}) => seen.push({dt, timeSeconds: frame.timeSeconds}),
  });
  session.setRunning(true);
  session.tick(0); // advance(0) → no fixed steps → no callback
  assert.equal(runtime.advances[0].seconds, 0);
  assert.equal(seen.length, 0);

  session.tick(1); // 1ms wall: remainder only, still no 120Hz tick
  assert.equal(runtime.advances.at(-1).seconds, 0.001);
  assert.equal(seen.length, 0);
  assert.equal(session.snapshot().frame.timeSeconds, 0);

  session.tick(1 + 25); // +24ms → total remainder crosses one 1/120 step
  assert.ok(seen.length >= 1);
  for (const item of seen) {
    assert.ok(item.dt > 0);
    assert.ok(Math.abs(item.dt / (1 / 120) - Math.round(item.dt / (1 / 120))) < 1e-9);
  }
  assert.equal(seen.reduce((s, a) => s + a.dt, 0), session.snapshot().frame.timeSeconds);
  session.dispose();
});

test('backward clock rejects before mutation', () => {
  const {session, runtime} = create({onAdvance: null});
  session.setRunning(true);
  session.tick(1000);
  const before = session.snapshot();
  const count = runtime.advances.length;
  assert.throws(() => session.tick(999), /backwards/);
  assert.deepEqual(session.snapshot(), before);
  assert.equal(runtime.advances.length, count);
  assert.throws(() => session.tick(Number.NaN), /nowMs/);
  assert.deepEqual(session.snapshot(), before);
  session.dispose();
});

test('runtime or callback failure poisons publication and blocks further ticks', () => {
  const {session, runtime} = create({
    onAdvance: () => {
      throw Error('listener failed');
    },
  });
  session.setRunning(true);
  session.tick(0);
  assert.throws(() => session.tick(250), /listener failed/);
  assert.throws(() => session.tick(500), /faulted/);
  assert.throws(() => session.snapshot(), /faulted/);
  assert.throws(() => session.manualStep(0.25), /faulted/);
  assert.throws(() => session.setRunning(true), /faulted/);
  session.dispose();
  assert.equal(runtime.disposals, 1);

  const second = create({onAdvance: null});
  second.session.setRunning(true);
  second.session.tick(0);
  second.runtime.failNextAdvance();
  assert.throws(() => second.session.tick(100), /solver failure/);
  assert.throws(() => second.session.tick(200), /faulted/);
  second.session.dispose();
});

test('dispose frees runtime once and rejects later use; failed create does not own runtime', () => {
  const runtime = fakeRuntime({failSnapshot: true});
  assert.throws(() => createRocketFlightSession({runtime}), /bad initial snapshot/);
  assert.equal(runtime.disposals, 0);

  const {session, runtime: owned} = create({onAdvance: null});
  session.dispose();
  session.dispose();
  assert.equal(owned.disposals, 1);
  assert.throws(() => session.tick(1), /disposed/);
  assert.throws(() => session.snapshot(), /disposed/);
  assert.throws(() => session.setControls({pitch: 0, yaw: 0, throttle: 0}), /disposed/);
});
