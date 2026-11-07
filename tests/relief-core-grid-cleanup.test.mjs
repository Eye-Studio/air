import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupReliefCoreGridDevice as cleanup } from '../tools/relief-core-grid-dawn.mjs';
test('cleanup continues independently after scope, queue, buffer and device failures', async () => {
  const order = [], fail = label => () => { order.push(label); throw Error(label); };
  const device = { popErrorScope: fail('scope'), queue: { onSubmittedWorkDone: fail('queue') },
    destroy: fail('device'), removeEventListener: () => order.push('listener') };
  const result = await cleanup({ device, owned: [{ destroy: fail('buffer0') }, { destroy: () => order.push('buffer1') }],
    lost: new Promise(() => {}), uncaptured() {}, beginDestroy: () => order.push('flag') });
  assert.deepEqual(order, ['scope', 'queue', 'buffer0', 'buffer1', 'flag', 'device', 'listener']);
  assert.equal(result.cleanupErrors.length, 4); assert.deepEqual(result.errors, []);
});
test('validation errors are retained and normal teardown awaits lost after marking destruction', async () => {
  const order = [];
  const device = { popErrorScope: async () => ({ message: 'validation' }), queue: { onSubmittedWorkDone: async () => {} },
    destroy: () => order.push('device'), removeEventListener: () => order.push('listener') };
  const result = await cleanup({ device, owned: [], lost: Promise.resolve(), uncaptured() {}, beginDestroy: () => order.push('flag') });
  assert.deepEqual(result, { errors: ['validation'], cleanupErrors: [] }); assert.deepEqual(order, ['flag', 'device', 'listener']);
});
