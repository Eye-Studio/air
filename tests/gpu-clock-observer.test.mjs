import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { startGpuClockObserver } from '../tools/gpu-clock-observer.mjs';

function mock(autoClose = true) {
  const child = new EventEmitter(); child.pid = 42;
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kills = []; child.unrefs = 0;
  child.kill = signal => { child.kills.push(signal ?? 'SIGTERM');
    if (autoClose) queueMicrotask(() => child.emit('close', null, signal ?? 'SIGTERM')); return true; };
  child.unref = () => { child.unrefs++; };
  const calls = []; let clock = 0;
  const observer = startGpuClockObserver({ spawnImpl: (...args) => { calls.push(args); return child; }, now: () => ++clock });
  return { child, calls, observer };
}

test('only static passive query arguments and hidden owned pipes are used', async () => {
  const { child, calls, observer } = mock(); child.stdout.write('sample\n');
  const report = await observer.stop();
  assert.deepEqual(calls, [['nvidia-smi', [
    '--query-gpu=timestamp,index,name,pstate,clocks.current.graphics,clocks.current.memory,utilization.gpu,power.draw',
    '--format=csv,noheader', '-lms', '100',
  ], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }]]);
  assert.equal(report.available, true); assert.equal(report.captureOnly, true);
  assert.equal(report.settingsModified, false); assert.equal(report.countersModified, false);
  assert.equal(report.jobInheritanceVerified, false); assert.deepEqual(child.kills, ['SIGTERM']);
});

test('split complete raw lines get host receipt times, partial trailing text is not a row', async () => {
  const { child, observer } = mock();
  child.stdout.write('native,time,'); child.stdout.write('P2\r\nnext'); child.stdout.write(',P0\npartial');
  const p = observer.stop(); assert.equal(observer.stop(), p);
  const report = await p;
  assert.deepEqual(report.rows, [{ hostMs: 2, line: 'native,time,P2' }, { hostMs: 3, line: 'next,P0' }]);
  assert.equal(report.incompleteStdoutBytes, 7); assert.equal(report.closeObserved, true);
  assert.deepEqual(child.kills, ['SIGTERM']); assert.equal(await observer.stop(), report);
});

test('stdout and stderr are bounded while excess data is drained and reported', async () => {
  const { child, observer } = mock();
  child.stdout.write(Buffer.alloc(65534, 97)); child.stdout.write('\nB\n');
  child.stderr.write(Buffer.alloc(4096, 101));
  const report = await observer.stop();
  assert.equal(report.stdoutBytesRetained, 65536); assert.equal(report.stdoutBytesObserved, 65537);
  assert.equal(report.stdoutTruncated, true); assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].line.length, 65534); assert.equal(report.incompleteStdoutBytes, 1);
  assert.equal(Buffer.byteLength(report.stderr), 2048); assert.equal(report.stderrTruncated, true);
});

test('missing binary and process errors are explicit unavailable reports, never caller exceptions', async () => {
  const unavailable = startGpuClockObserver({ spawnImpl() { throw Error('ENOENT'); }, now: () => 0 });
  assert.equal((await unavailable.stop()).status, 'unavailable');
  const { child, observer } = mock(); child.pid = undefined;
  child.emit('error', Error('ENOENT asynchronous'));
  const report = await observer.stop(); assert.equal(report.available, false);
  assert.match(report.errors.join('\n'), /ENOENT/); assert.deepEqual(child.kills, []);
  child.emit('error', Error('late error must not escape'));
});

test('20s wall timer stops only the owned child', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { child, observer } = mock(false); child.stdout.write('sample\n');
  t.mock.timers.tick(19999); assert.deepEqual(child.kills, []);
  t.mock.timers.tick(1); assert.deepEqual(child.kills, ['SIGTERM']);
  child.emit('close', null, 'SIGTERM');
  const report = await observer.stop(); assert.equal(report.stopReason, 'wall-limit'); assert.equal(report.timedOut, false);
});

test('close wait is bounded to2s, retries only the owned handle once and reports timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { child, observer } = mock(false); child.stdout.write('sample\n');
  const p = observer.stop(); t.mock.timers.tick(1999); assert.deepEqual(child.kills, ['SIGTERM']);
  t.mock.timers.tick(1);
  const report = await p;
  assert.deepEqual(child.kills, ['SIGTERM', 'SIGKILL']); assert.equal(report.status, 'timeout');
  assert.equal(report.available, false); assert.equal(report.closeObserved, false); assert.equal(child.unrefs, 1);
  assert.equal(observer.stop(), p); assert.equal(report.rows.length, 1);
});
