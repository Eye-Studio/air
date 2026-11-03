import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { readPrimarySourcePacket, inspectPrimaryRelief } from '../tools/primary-source-packet.mjs';

const context = { window: {}, TextEncoder, Blob, crypto: webcrypto };
vm.runInNewContext(await readFile(new URL('../rhi/webgpu-primary-readback.js', import.meta.url), 'utf8'), context);
const pack = context.window.EngineWebGPUPrimaryReadback.packSource;
function input() {
  const uniforms = Array(124).fill(0); uniforms[72] = -0;
  const relief = new Float32Array(32); relief.set([1, 1, 4, 2, -1, 1, 1]);
  return { serial: 12, generation: 2, width: 17, height: 9, view: { uniforms },
    resources: { uniform: new Uint8Array(new Float32Array(uniforms).buffer), terrain: new Uint8Array(16),
      relief: new Uint8Array(relief.buffer) } };
}
const encoded = async result => new Uint8Array(await (await pack(result)).arrayBuffer());
function changeHeader(bytes, change) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), length = view.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + length))); change(header);
  const next = new TextEncoder().encode(JSON.stringify(header)), output = new Uint8Array(bytes.length - length + next.length);
  output.set(bytes.subarray(0, 12)); new DataView(output.buffer).setUint32(8, next.length, true);
  output.set(next, 12); output.set(bytes.subarray(12 + length), 12 + next.length); return output;
}
test('source codec preserves negative-zero metadata and distinguishes logical packet from binding tail', async () => {
  const bytes = await encoded(input()), result = readPrimarySourcePacket(bytes);
  assert.deepEqual(result.jsonSignedZeroLoss, []);
  assert.deepEqual(result.metadata.uniformNegativeZeroWords, [72]);
  const relief = inspectPrimaryRelief(result);
  assert.equal(relief.logical.length, 24); assert.equal(relief.retainedTailBytes, 32);
  assert.equal(relief.profile.kind, 'overview-v1/no-fine/no-point');
  bytes.fill(255); assert.equal(result.resources.relief[0], 0, 'decoder owns captured bytes');
});
test('legacy JSON signed-zero loss is reported, not mistaken for a different numeric uniform', async () => {
  const bytes = changeHeader(await encoded(input()), header => { delete header.uniformNegativeZeroWords; });
  assert.deepEqual(readPrimarySourcePacket(bytes).jsonSignedZeroLoss, [72]);
});
test('checksum, truncation, trailing bytes, wrong section order and metadata mismatch reject', async () => {
  const bytes = await encoded(input());
  const corrupt = bytes.slice(); corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => readPrimarySourcePacket(corrupt), /checksum/);
  assert.throws(() => readPrimarySourcePacket(bytes.subarray(0, bytes.length - 1)), /extent/);
  const trailing = new Uint8Array(bytes.length + 1); trailing.set(bytes);
  assert.throws(() => readPrimarySourcePacket(trailing), /trailing/);
  assert.throws(() => readPrimarySourcePacket(changeHeader(bytes, h => { h.sections.reverse(); })), /extent\/order/);
  assert.throws(() => readPrimarySourcePacket(changeHeader(bytes, h => { h.view.uniforms[8] = 1; })), /uniform mismatch/);
  assert.throws(() => readPrimarySourcePacket(changeHeader(bytes, h => { h.uniformNegativeZeroWords = [72, 72]; })), /signed-zero/);
});
test('logical relief does not silently accept unknown schema or invalid descriptor extent', async () => {
  const result = readPrimarySourcePacket(await encoded(input()));
  new Float32Array(result.resources.relief.buffer)[0] = 2;
  assert.throws(() => inspectPrimaryRelief(result), /unsupported/);
  const p = new Float32Array(result.resources.relief.buffer); p[0] = 3; p[15] = 1000;
  assert.throws(() => inspectPrimaryRelief(result), /descriptor extent/);
});
test('actual submitted Earth capture authenticates source identity and allocated versus logical extent', async () => {
  const bytes = gunzipSync(await readFile(new URL('../docs/evidence/primary-source-capture-2026-11-03/source-34.airprimary.gz', import.meta.url)));
  const packet = readPrimarySourcePacket(bytes), relief = inspectPrimaryRelief(packet);
  assert.equal(packet.sha256, 'd03818780664970a5e88509e80342cd77670fa1e288ad89ef9ee0ffb0ed30845');
  assert.equal(packet.metadata.serial, 34);
  assert.equal(packet.metadata.view.primarySeed.admitted, true);
  assert.deepEqual(packet.jsonSignedZeroLoss, [72, 92, 112]);
  assert.equal(relief.profile.version, 3); assert.equal(relief.profile.pointWidth, 513);
  assert.equal(relief.logicalBytes, 11833716); assert.equal(relief.retainedTailBytes, 8802128);
  assert.equal(relief.logicalSha256, '3a41738ea0dd6cb097287fdc27f6327c0bd254b33f74b0beea0cfe161a053dcb');
});
