import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RASTER_PRIMARY_STATIC_FLAGS, packRasterPrimaryFrame, decodeRasterPrimaryPixel,
} from '../engine/render/raster-primary-material.mjs';

const material = () => ({ roughness: 0.3, emission: 2, reflectivity: 0.6 });
const pixel = () => [[0, 0.6, 0.8, 1234567], [0.2, 0.4, 0.8, 0.6], [0.3, 2, 128, -1]];

test('static flags exclude late atmosphere and legacy raster motion', () => {
  assert.equal(RASTER_PRIMARY_STATIC_FLAGS, 128);
  assert.equal(RASTER_PRIMARY_STATIC_FLAGS & (16 | 64), 0);
});

test('explicit planet129 retains low gravity-body classification without legacy motion', () => {
  const input=pixel();input[2][2]=129;
  const decoded=decodeRasterPrimaryPixel(...input);
  assert.equal(decoded.flags,129);assert.equal(decoded.flags&1,1);assert.equal(decoded.flags&64,0);
  assert.deepEqual(decoded.normal,[0,.6,.8]);assert.deepEqual(decoded.color,[.2,.4,.8]);
});

test('frame packing copies 104 floats and changes only the three material words', () => {
  const frame = Float32Array.from({ length: 104 }, (_, i) => i - 52.25);
  frame[0] = -0;
  const before = frame.slice();
  const inputMaterial = Object.freeze(material());
  const packed = packRasterPrimaryFrame(frame, inputMaterial);
  assert.ok(packed instanceof Float32Array);
  assert.equal(packed.length, 104);
  assert.notEqual(packed.buffer, frame.buffer);
  for (let i = 0; i < 104; i++) {
    const expected = i === 55 ? inputMaterial.roughness
      : i === 59 ? inputMaterial.emission : i === 63 ? inputMaterial.reflectivity : before[i];
    assert.ok(Object.is(packed[i], Math.fround(expected)), `word ${i}`);
  }
  assert.deepEqual(frame, before);
  assert.deepEqual(inputMaterial, material());
  packed[1] = 999;
  assert.equal(frame[1], before[1]);
});

test('frame packing validates type, extent and every original finite word', () => {
  for (const frame of [null, [], new Float64Array(104), new Float32Array(103), new Float32Array(105)]) {
    assert.throws(() => packRasterPrimaryFrame(frame, material()), TypeError);
  }
  for (const index of [0, 55, 59, 63, 103]) {
    for (const value of [NaN, Infinity, -Infinity]) {
      const frame = new Float32Array(104);
      frame[index] = value;
      const before = frame.slice();
      assert.throws(() => packRasterPrimaryFrame(frame, material()), RangeError);
      assert.deepEqual(frame, before);
    }
  }
});

test('explicit scaled-primary units occupy camera.w without changing caller data', () => {
  const frame = new Float32Array(104), before = frame.slice();
  const packed = packRasterPrimaryFrame(frame, material(), 1000);
  assert.equal(packed[51], 1000); assert.deepEqual(frame, before);
  assert.equal(packRasterPrimaryFrame(frame, material())[51], 0, 'Legacy packing is unchanged');
  for (const scale of [0, -1, NaN, Infinity, .001]) assert.throws(() => packRasterPrimaryFrame(frame, material(), scale), RangeError);
});

test('material bounds accept endpoints and reject invalid or missing scalars without mutation', () => {
  const frame = new Float32Array(104);
  for (const value of [
    { roughness: 0.04, emission: 0, reflectivity: 0 },
    { roughness: 1, emission: 65504, reflectivity: 1 },
  ]) {
    const packed = packRasterPrimaryFrame(frame, value);
    assert.equal(packed[55], Math.fround(value.roughness));
    assert.equal(packed[59], value.emission);
    assert.equal(packed[63], value.reflectivity);
  }
  for (const [key, invalid] of [
    ['roughness', [0, 0.04 - Number.EPSILON, 1 + Number.EPSILON]],
    ['emission', [-Number.EPSILON, 65505]],
    ['reflectivity', [-Number.EPSILON, 1 + Number.EPSILON]],
  ]) {
    for (const value of [...invalid, NaN, Infinity, -Infinity, undefined, null, '0.5']) {
      const input = { ...material(), [key]: value };
      const before = { ...input };
      assert.throws(() => packRasterPrimaryFrame(frame, input), RangeError);
      assert.deepEqual(input, before);
      assert.deepEqual(frame, new Float32Array(104));
    }
  }
  for (const value of [null, undefined, 0]) {
    assert.throws(() => packRasterPrimaryFrame(frame, value), TypeError);
  }
});

test('reference decoder returns unlit material and metric depth without aliasing or mutation', () => {
  const input = pixel().map(Object.freeze);
  const decoded = decodeRasterPrimaryPixel(...input);
  assert.deepEqual(decoded, {
    t: 1234567, normal: [0, 0.6, 0.8], color: [0.2, 0.4, 0.8],
    roughness: 0.3, emission: 2, reflectivity: 0.6, flags: 128, sphereId: -1,
  });
  assert.equal(Object.getPrototypeOf(decoded), Object.prototype);
  decoded.normal[0] = 1;
  decoded.color[0] = 1;
  assert.deepEqual(input, pixel());
});

test('decoder accepts boundary materials, HDR albedo and tolerant Float32 normals', () => {
  assert.doesNotThrow(() => decodeRasterPrimaryPixel(
    new Float32Array([0, 0.6, 0.8, 1e9]), [0, 65504, 1, 0], [0.04, 0, 128, -1]));
  const decoded = decodeRasterPrimaryPixel([0, 0, 1.0005, 1], [0, 1, 65504, 1], [1, 65504, 128, -1]);
  assert.equal(decoded.normal[2], 1.0005); // Validation must not silently renormalize.
});

test('decoder rejects malformed vectors and invalid geometry/material metadata', () => {
  for (let vector = 0; vector < 3; vector++) {
    for (const value of [null, {}, [0, 0, 0], [0, 0, 0, 0, 0]]) {
      const input = pixel(); input[vector] = value;
      assert.throws(() => decodeRasterPrimaryPixel(...input), TypeError);
    }
    for (let component = 0; component < 4; component++) {
      for (const value of [NaN, Infinity, -Infinity, undefined, '1']) {
        const input = pixel(); input[vector][component] = value;
        assert.throws(() => decodeRasterPrimaryPixel(...input), RangeError);
      }
    }
  }
  const invalid = [
    [0, 3, 0], [0, 3, -1], [0, 1, 0], [0, 2, 1.01],
    [1, 0, -0.01], [1, 1, 65505], [1, 2, -1],
    [1, 3, -0.01], [1, 3, 1.01],
    [2, 0, 0.039], [2, 0, 1.01], [2, 1, -1], [2, 1, 65505],
    ...[0, 16, 64, 80, 128.01, 128 | 16, 128 | 64, 128 | 2].map(value => [2, 2, value]),
    [2, 3, 0], [2, 3, -2],
  ];
  for (const [vector, component, value] of invalid) {
    const input = pixel(); input[vector][component] = value;
    const before = input.map(v => v.slice());
    assert.throws(() => decodeRasterPrimaryPixel(...input), RangeError, `${vector}:${component}=${value}`);
    assert.deepEqual(input, before);
  }
});
