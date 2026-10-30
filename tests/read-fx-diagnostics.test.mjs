import test from 'node:test';
import assert from 'node:assert/strict';
import { readFxDiagnostics } from '../tools/candidates/read-fx-diagnostics.mjs';

function fixture({ map, validation = null, width = 17, height = 3 } = {}) {
  const calls = [], texture = {}, target = { texture, width, height, generation: 1, format: 'rgba16float' };
  let data, destroyed = false, unmapped = false;
  const buffer = { mapAsync: () => map ? map() : Promise.resolve(),
    getMappedRange: () => data, unmap: () => { unmapped = true; }, destroy: () => { destroyed = true; } };
  const device = { limits: { maxBufferSize: 64 * 1024 * 1024 },
    pushErrorScope: kind => calls.push(['push', kind]), popErrorScope: async () => { calls.push(['pop']); return validation; },
    createBuffer: descriptor => { calls.push(['buffer', descriptor]); data = new ArrayBuffer(descriptor.size); return buffer; },
    createCommandEncoder: () => ({ copyTextureToBuffer: (...args) => calls.push(['copy', ...args]), finish: () => 'commands' }),
    queue: { submit: commands => calls.push(['submit', commands]) } };
  return { calls, target, buffer, device, get destroyed() { return destroyed; }, get unmapped() { return unmapped; },
    ports: { device, getTarget: () => target, bufferUsage: { COPY_DST: 2, MAP_READ: 1 }, mapMode: { READ: 1 } } };
}

test('bounded copy uses aligned rows, detached CPU data and retires staging', async () => {
  const f = fixture(), result = await readFxDiagnostics(f.ports);
  assert.equal(result.bytesPerRow, 256); assert.equal(result.data.length, 256 * 3 / 2);
  assert.equal(result.width, 17); assert.equal(result.generation, 1);
  assert.equal(f.calls.filter(x => x[0] === 'push').length, 1);
  assert.equal(f.calls.filter(x => x[0] === 'pop').length, 1);
  assert.equal(f.destroyed, true); assert.equal(f.unmapped, true);
});

test('invalid target and budget reject before GPU allocation', async () => {
  for (const overrides of [{ width: 0 }, { width: 4096, height: 4096 }, { format: 'rgba32float' }]) {
    const f = fixture(); Object.assign(f.target, overrides);
    await assert.rejects(readFxDiagnostics(f.ports), /target|budget/);
    assert.equal(f.calls.length, 0);
  }
});

test('resize during map rejects a stale result and still retires staging', async () => {
  const f = fixture({ map: () => { f.target.generation++; return Promise.resolve(); } });
  await assert.rejects(readFxDiagnostics(f.ports), /generation retired/);
  assert.equal(f.destroyed, true); assert.equal(f.unmapped, true);
});

test('validation failure, map failure and timeout release resources', async () => {
  const invalid = fixture({ validation: { message: 'copy rejected' } });
  await assert.rejects(readFxDiagnostics(invalid.ports), /copy rejected/); assert.equal(invalid.destroyed, true);
  const failed = fixture({ map: () => Promise.reject(Error('map failed')) });
  await assert.rejects(readFxDiagnostics(failed.ports), /map failed/); assert.equal(failed.destroyed, true);
  const stalled = fixture({ map: () => new Promise(() => {}) });
  await assert.rejects(readFxDiagnostics({ ...stalled.ports, timeoutMs: 5 }), /timeout/);
  assert.equal(stalled.destroyed, true);
});

test('pre-abort does no GPU work; in-flight cancellation destroys its staging', async () => {
  const controller = new AbortController(); controller.abort(Error('scene gone'));
  const before = fixture(); await assert.rejects(readFxDiagnostics({ ...before.ports, signal: controller.signal }), /scene gone/);
  assert.equal(before.calls.length, 0);
  const active = new AbortController(), pending = fixture({ map: () => new Promise(() => {}) });
  const capture = readFxDiagnostics({ ...pending.ports, signal: active.signal }); active.abort(Error('scene retired'));
  await assert.rejects(capture, /scene retired/); assert.equal(pending.destroyed, true);
});
