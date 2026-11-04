import test from 'node:test';
import assert from 'node:assert/strict';
import { specularCaptureBlob } from '../rhi/specular-capture-file.mjs';
import { inspectSpecularCapture } from '../tools/inspect-specular-capture.mjs';

async function inventory(words, incoming = words) {
  const resource = (id, values) => {
    const bytes = new Uint8Array(8), view = new DataView(bytes.buffer);
    values.forEach((word, index) => view.setUint16(index * 2, word, true));
    return { id, descriptor: { kind: 'texture', format: 'rgba16float' }, parts: [{ bytes }] };
  };
  const capture = { schemaVersion: 1, kind: 'single-frame-specular-capture',
    frame: { serial: 1 }, manifest: { bank: {}, stages: [{ id: 'test', code: 'exact source' }] },
    transport: { plan: { tiles: [] } }, inputs: [resource('group1:8', incoming), resource('group1:4', incoming)],
    output: [resource('group1:9', words)] };
  return inspectSpecularCapture(new Uint8Array(await specularCaptureBlob(capture).arrayBuffer()));
}

test('inventory hashes bytes/source without retaining raw payload and detects unchanged output', async () => {
  const result = await inventory([0, 0x3c00, 0x8000, 0x4000]);
  assert.equal(result.nonFiniteHalfWords, 0);
  assert.equal(result.outputEqualsIncoming, true);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.match(result.stages[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.stages[0].sourceBytes, 12);
  assert.equal(result.stages[0].code, undefined);
  assert.equal(result.output[0].parts[0].bytes, undefined);
  assert.equal(result.output[0].parts[0].byteLength, 8);
  assert.deepEqual(result.outputVsLitColorRgb, { differingPixels: 0, differingRgbValues: 0,
    nonfiniteRgbValues: 0, maxAbsoluteRgbError: 0 });
});

test('inventory counts all signed infinity/NaN half words, not finite subnormals', async () => {
  const result = await inventory([0x7c00, 0xfc00, 0x7e00, 1], [0, 0, 0, 0]);
  assert.equal(result.nonFiniteHalfWords, 3);
  assert.equal(result.outputEqualsIncoming, false);
  assert.equal(result.outputVsLitColorRgb.nonfiniteRgbValues, 3);
});

test('RGB contribution comparison excludes metadata alpha and decodes finite half differences', async () => {
  const onlyAlpha = await inventory([0, 0x3c00, 0x4000, 0x4200], [0, 0x3c00, 0x4000, 0]);
  assert.equal(onlyAlpha.outputEqualsIncoming, false);
  assert.equal(onlyAlpha.outputVsLitColorRgb.differingPixels, 0);
  const rgb = await inventory([0, 0x4000, 0x4000, 0], [0, 0x3c00, 0x4000, 0]);
  assert.deepEqual(rgb.outputVsLitColorRgb, { differingPixels: 1, differingRgbValues: 1,
    nonfiniteRgbValues: 0, maxAbsoluteRgbError: 1 });
});
