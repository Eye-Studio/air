import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeReliefRadialWorldFrame as encode } from '../tools/relief-radial-world-frame.mjs';

const fixture = () => ({ cameraPosition: [1, -2, 3.5], cameraHeight: 1000,
  bodyCenter: [0, -2489465, -5864888.5], radius: 6371000 });

export const cpuChecks = [
  ['32B two-vec4 ABI uses exact little-endian offsets', () => {
    const input = fixture(), packet = encode(input);
    assert.equal(packet.stride, 32); assert.equal(packet.bytes.length, 32);
    const expected = new Uint8Array(32), view = new DataView(expected.buffer);
    [1, -2, 3.5, 1000, 0, -2489465, -5864888.5, 6371000].forEach((v, i) => {
      assert.equal(packet.bytes.readFloatLE(i * 4), v); view.setFloat32(i * 4, v, true);
    });
    assert.equal(packet.bytes.toString('hex'), Buffer.from(expected).toString('hex'));
    assert.equal(packet.bytes.readUInt32LE(0), 0x3f800000);
    assert.equal(packet.bytes.readFloatLE(12), input.cameraHeight);
    assert.equal(packet.bytes.readFloatLE(28), input.radius);
  }],
  ['metadata is deeply frozen, detached, and contains only raw frame fields', () => {
    const input = fixture(), before = JSON.stringify(input), packet = encode(input);
    assert.equal(JSON.stringify(packet.frame), before);
    assert.ok(Object.isFrozen(packet) && Object.isFrozen(packet.frame)
      && Object.isFrozen(packet.frame.cameraPosition) && Object.isFrozen(packet.frame.bodyCenter));
    assert.deepEqual(Object.keys(packet.frame).sort(), ['bodyCenter', 'cameraHeight', 'cameraPosition', 'radius']);
    input.cameraPosition[0] = 99; input.bodyCenter[1] = 42; input.cameraHeight = -1; input.radius = 50000;
    assert.equal(packet.bytes.readFloatLE(0), 1); assert.equal(packet.frame.bodyCenter[1], -2489465);
    assert.equal(packet.frame.cameraHeight, 1000); assert.equal(packet.frame.radius, 6371000);
    assert.throws(() => { packet.frame.cameraPosition[0] = 0; }, TypeError);
  }],
  ['fresh encoding and upload bytes never alias inputs or other packets', () => {
    const input = fixture(); input.cameraPosition = Float32Array.from(input.cameraPosition);
    input.bodyCenter = new Float32Array([11, 12, 13, 14, 15]).subarray(1, 4);
    const first = encode(input), second = encode(input);
    assert.equal(first.bytes.toString('hex'), second.bytes.toString('hex'));
    first.bytes.fill(0); input.cameraPosition.fill(99); input.bodyCenter.fill(77);
    assert.equal(second.bytes.readFloatLE(0), 1); assert.equal(second.bytes.readFloatLE(16), 12);
    assert.equal(second.frame.bodyCenter[0], 12); assert.equal(first.frame.cameraPosition[0], 1);
    assert.equal(encode(input).bytes.readFloatLE(0), 99);
  }],
  ['inclusive magnitude limits, strict radius floor, signed zeros and zero center difference', () => {
    const input = { cameraPosition: [-1e9, 1e9, -0], cameraHeight: -1e9,
      bodyCenter: [-1e9, 1e9, -0], radius: 1e9 };
    const packet = encode(input);
    assert.equal(packet.bytes.readUInt32LE(8), 0x80000000);
    assert.equal(packet.bytes.readUInt32LE(24), 0x80000000);
    assert.ok(Object.is(packet.frame.cameraPosition[2], -0));
    assert.equal(packet.bytes.readFloatLE(28), 1e9);
    assert.equal(encode({ ...fixture(), radius: Math.fround(12000 + .001) }).frame.radius, Math.fround(12000 + .001));
    assert.throws(() => encode({ ...fixture(), radius: 12000 }), TypeError);
  }],
  ['sparse, malformed, shared and non-F32 vector inputs reject', () => {
    for (const value of [null, [], [1, 2], [1, 2, 3, 4], Array(3), [1, , 3], [NaN, 0, 0],
      [Infinity, 0, 0], [.1, 0, 0], [Math.fround(1e9 + 128), 0, 0], new Float64Array(3),
      new Float32Array(new SharedArrayBuffer(12))]) {
      for (const key of ['cameraPosition', 'bodyCenter']) assert.throws(() => encode({ ...fixture(), [key]: value }), TypeError);
    }
    for (const input of [null, undefined, {}, new SharedArrayBuffer(32)]) assert.throws(() => encode(input), TypeError);
  }],
  ['nonfinite, non-F32, oversized or malformed scalar fields reject without mutation', () => {
    for (const value of [NaN, Infinity, -Infinity, .1, '1000', null, undefined, Math.fround(1e9 + 128), -Math.fround(1e9 + 128)]) {
      for (const key of ['cameraHeight', 'radius']) {
        const input = { ...fixture(), [key]: value }, before = JSON.stringify(input);
        assert.throws(() => encode(input), TypeError); assert.equal(JSON.stringify(input), before);
      }
    }
    for (const radius of [0, -1, 11999, 12000]) assert.throws(() => encode({ ...fixture(), radius }), TypeError);
  }],
];
for (const [name, check] of cpuChecks) test(name, check);
