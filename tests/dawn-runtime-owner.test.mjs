import test from 'node:test';
import assert from 'node:assert/strict';
import { withDawnRuntime } from '../tools/dawn-runtime-owner.mjs';

const references = gpu => Object.getOwnPropertySymbols(globalThis).filter(k => globalThis[k] === gpu);

test('observable runtime owner survives asynchronous use and releases after success', async () => {
  const gpu = {};
  assert.equal(references(gpu).length, 0);
  const result = await withDawnRuntime(gpu, async value => {
    assert.equal(value, gpu);
    assert.equal(references(gpu).length, 1);
    await Promise.resolve();
    assert.equal(references(gpu).length, 1);
    return 42;
  });
  assert.equal(result, 42);
  assert.equal(references(gpu).length, 0);
});

test('rejected and synchronous-throw callbacks release the owner without hiding errors', async () => {
  const gpu = {}, failure = Error('failure');
  for (const run of [() => { throw failure; }, async () => { await Promise.resolve(); throw failure; }]) {
    await assert.rejects(withDawnRuntime(gpu, run), e => e === failure);
    assert.equal(references(gpu).length, 0);
  }
});

test('nested owners for the same runtime retire independently', async () => {
  const gpu = {};
  await withDawnRuntime(gpu, async () => {
    assert.equal(references(gpu).length, 1);
    await withDawnRuntime(gpu, async () => assert.equal(references(gpu).length, 2));
    assert.equal(references(gpu).length, 1);
  });
  assert.equal(references(gpu).length, 0);
});

test('invalid inputs allocate no observable owner', async () => {
  for (const gpu of [null, undefined, 0, 'gpu']) await assert.rejects(withDawnRuntime(gpu, () => {}), TypeError);
  await assert.rejects(withDawnRuntime({}, null), TypeError);
});
