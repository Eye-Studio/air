import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createIndirectReconstructionExtentGate } from '../engine/render/indirect-reconstruction-extent.mjs';
import { planIndirectContinuation } from '../engine/render/indirect-continuation-plan.mjs';

const limits = overrides => ({ maxTextureDimension2D: 16384,
  maxBufferSize: 256 * 1024 * 1024, maxStorageBufferBindingSize: 128 * 1024 * 1024,
  maxStorageTexturesPerShaderStage: 6, minUniformBufferOffsetAlignment: 256, ...overrides });

test('4K qualifies, 8K rejects, resize back restores admission', () => {
  const gate = createIndirectReconstructionExtentGate(limits());
  for (const [w, h, expected] of [[3840, 2160, true], [7680, 4320, false],
    [3840, 2160, true], [1, 1, true], [4096, 4096, true], [4097, 4096, false]]) {
    assert.equal(gate(w, h), expected, `${w}x${h}`);
  }
});

test('dimensions must be finite positive integers, with no coercion', () => {
  const gate = createIndirectReconstructionExtentGate(limits());
  for (const invalid of [0, -1, 1.5, NaN, Infinity, -Infinity, '64', null,
    undefined, true, 2 ** 53, 1n, Symbol('width')]) {
    assert.equal(gate(invalid, 64), false);
    assert.equal(gate(64, invalid), false);
  }
});

test('texture dimension limits apply independently to both axes', () => {
  const gate = createIndirectReconstructionExtentGate(limits({ maxTextureDimension2D: 512 }));
  assert.equal(gate(512, 512), true);
  assert.equal(gate(513, 1), false);
  assert.equal(gate(1, 513), false);
});

test('coverage bytes honor both buffer and storage binding limits inclusively', () => {
  for (const key of ['maxBufferSize', 'maxStorageBufferBindingSize']) {
    const gate = createIndirectReconstructionExtentGate(limits({ [key]: 16384 }));
    assert.equal(gate(64, 64), true);
    assert.equal(gate(65, 64), false);
    assert.equal(gate(64, 64), true);
  }
});

test('six storage textures are an explicit required capability', () => {
  for (const count of [0, 4, 5, undefined, null, NaN]) {
    assert.equal(createIndirectReconstructionExtentGate(limits({ maxStorageTexturesPerShaderStage: count }))(1, 1), false);
  }
  for (const count of [6, 8]) {
    assert.equal(createIndirectReconstructionExtentGate(limits({ maxStorageTexturesPerShaderStage: count }))(1, 1), true);
  }
});

test('full exact tile limit rejects thin extents even when sparse tiles would fit', () => {
  const gate = createIndirectReconstructionExtentGate(limits({ maxTextureDimension2D: 524288 }));
  assert.equal(gate(262144, 1), true);
  assert.equal(gate(262145, 1), false);
  assert.equal(gate(1, 262145), false);
});

test('uniform plane capacity and actual planner alignment are admission constraints', () => {
  const gate = createIndirectReconstructionExtentGate(limits({ maxBufferSize: 65536,
    minUniformBufferOffsetAlignment: 65536 }));
  assert.equal(gate(64, 1), true);
  assert.equal(gate(65, 1), false, 'coverage fits but two uniform records do not');
  for (const alignment of [0, 8, 17, 48, 65537, NaN]) {
    assert.equal(createIndirectReconstructionExtentGate(limits({ minUniformBufferOffsetAlignment: alignment }))(1, 1), false);
  }
});

test('resource defaults match the owner while texture capability remains explicit', () => {
  const gate = createIndirectReconstructionExtentGate({ maxStorageTexturesPerShaderStage: 6 });
  assert.equal(gate(3840, 2160), true);
  assert.equal(gate(16385, 1), false);
  assert.equal(createIndirectReconstructionExtentGate()(1, 1), false);
});

test('actual planner runs only on changed qualifying extents, including cached rejection', () => {
  const source = readFileSync(new URL('../engine/render/indirect-reconstruction-extent.mjs', import.meta.url), 'utf8');
  const calls = [];
  const context = vm.createContext({ planIndirectContinuation(options) {
    calls.push(options);
    return planIndirectContinuation(options);
  } });
  vm.runInContext(source.replace(/^import .*;\r?\n/, '')
    .replace('export function', 'function') + '\nglobalThis.createGate = createIndirectReconstructionExtentGate;', context);
  const gate = context.createGate(limits());
  for (let i = 0; i < 50; i++) assert.equal(gate(3840, 2160), true);
  assert.equal(calls.length, 1);
  for (let i = 0; i < 50; i++) assert.equal(gate(7680, 4320), false);
  assert.equal(calls.length, 2);
  assert.equal(gate(3840, 2160), true);
  assert.equal(calls.length, 3, 'only the last extent is retained');
  assert.equal(calls[0].width, 3840);
  assert.equal(calls[0].height, 2160);
  assert.equal(calls[0].maxTiles, 4096);
  assert.equal(calls[0].alignment, 256);
});
