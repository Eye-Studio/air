import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createCharacterShadowStatusMonitor } from '../rhi/character-shadow-status-monitor.mjs';

function fixture() {
  let time = 0, fenceFailure = false, lose;
  const events = [], buffers = [], failures = [];
  const device = { lost: new Promise(resolve => { lose = resolve; }),
    queue: { async onSubmittedWorkDone() { events.push('fence'); if (fenceFailure) throw Error('fence refused'); } },
    createBuffer(options) {
      const buffer = { ...options, word: 0, destroyed: false, resolve: null, reject: null,
        mapAsync() { events.push('map'); return new Promise((resolve, reject) => { this.resolve = resolve; this.reject = reject; }); },
        getMappedRange() { return new Uint32Array([this.word]).buffer; },
        unmap() { events.push('unmap'); }, destroy() { this.destroyed = true; events.push('destroy'); } };
      buffers.push(buffer); return buffer;
    } };
  const monitor = createCharacterShadowStatusMonitor(device, { now: () => time, onFailure: e => failures.push(e), intervalMs: 250 });
  const encoder = () => ({ copyBufferToBuffer(source, _a, target, _b, size) { events.push('copy'); assert.equal(size, 4); target.word = source.word; } });
  return { monitor, device, events, buffers, failures, encoder, lose,
    advance: () => { time += 250; }, failFence: value => { fenceFailure = value; },
    source: word => ({ size: 4, usage: 4 | 128, word }) };
}

test('status copy is sampled, nonblocking and mapped only after original submit', async () => {
  const f = fixture(), first = f.encoder();
  assert.equal(f.monitor.encode(first, f.source(0)), true);
  assert.deepEqual(f.events, ['copy']);
  assert.throws(() => f.monitor.encode(first, f.source(0)), /already sampled/);
  f.monitor.afterSubmit(first); await tick();
  assert.deepEqual(f.events, ['copy', 'map']);
  assert.equal(f.monitor.encode(f.encoder(), f.source(0)), false);
  f.buffers[0].resolve(); await tick();
  assert.equal(f.monitor.getSnapshot().samples, 1);
  assert.equal(f.monitor.getSnapshot().lastStatus, 0);
  f.advance(); const second = f.encoder();
  f.monitor.encode(second, f.source(3)); f.monitor.afterSubmit(second); await tick();
  f.buffers[0].resolve(); await tick();
  assert.equal(f.failures.length, 1);
  assert.match(f.failures[0].message, /rejected: 3/);
  assert.equal(f.monitor.getSnapshot().rejected, 1);
  assert.equal(f.monitor.encode(f.encoder(), f.source(0)), false);
  assert.equal(f.events.includes('fence'), false);
  await f.monitor.dispose();
  assert.equal(f.events.filter(e => e === 'fence').length, 1);
});

test('pool is bounded to three pending reads and late rejection fires only once', async () => {
  const f = fixture();
  for (let i = 0; i < 3; i++) {
    const encoder = f.encoder(); assert.equal(f.monitor.encode(encoder, f.source(1)), true);
    f.monitor.afterSubmit(encoder); f.advance();
  }
  assert.equal(f.monitor.encode(f.encoder(), f.source(0)), false);
  assert.equal(f.buffers.length, 3);
  await tick();
  for (const buffer of f.buffers) buffer.resolve();
  await tick();
  assert.equal(f.failures.length, 1);
  assert.equal(f.monitor.getSnapshot().pending, 0);
  await f.monitor.dispose();
});

test('abandoned encoder is never mapped, disposal requires explicit abort', async () => {
  const f = fixture(), encoder = f.encoder();
  f.monitor.encode(encoder, f.source(1));
  await assert.rejects(f.monitor.dispose(), /submit or abort/);
  assert.equal(f.buffers[0].destroyed, false);
  f.monitor.abort(encoder); await f.monitor.dispose();
  assert.equal(f.events.includes('map'), false);
  assert.equal(f.buffers[0].destroyed, true);
});

test('map failure latches recovery; disposal suppresses late callbacks and permits failed fence retry', async () => {
  const f = fixture(), encoder = f.encoder();
  f.monitor.encode(encoder, f.source(0)); f.monitor.afterSubmit(encoder); await tick();
  f.buffers[0].reject(Error('map failed')); await tick();
  assert.equal(f.failures.length, 1);
  f.failFence(true); await assert.rejects(f.monitor.dispose(), /fence refused/);
  assert.equal(f.buffers[0].destroyed, false);
  f.failFence(false); await f.monitor.dispose(); assert.equal(f.buffers[0].destroyed, true);

  const closed = fixture(), pending = closed.encoder();
  closed.monitor.encode(pending, closed.source(1)); closed.monitor.afterSubmit(pending); await tick();
  const disposal = closed.monitor.dispose();
  assert.equal(closed.monitor.dispose(), disposal);
  closed.buffers[0].resolve(); await disposal;
  assert.equal(closed.failures.length, 0);
});

test('device loss permits retirement and invalid configuration/source is rejected', async () => {
  const f = fixture();
  assert.throws(() => createCharacterShadowStatusMonitor(f.device, { onFailure() {}, intervalMs: -1 }), /interval/);
  assert.throws(() => f.monitor.encode(f.encoder(), { size: 4, usage: 128 }), /COPY_SRC/);
  f.lose(); await tick(); f.failFence(true);
  await f.monitor.dispose(); assert.equal(f.events.includes('fence'), false);
});
