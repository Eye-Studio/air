import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeIndirectPrimaryWitnesses } from '../tools/helpers/indirect-primary-witnesses.mjs';
import { rayBoxDistance } from '../tools/earth-house-sky-fixture.mjs';

function synthetic() {
  const width = 16, height = 8, frame = new Float32Array(128);
  frame.set([width, height]); frame[7] = 60; frame[57] = -6371000;
  frame.set([0, 0, 1], 72); frame.set([1, 0, 0], 76); frame.set([0, 1, 0], 80);
  const geometry = { spheres: [], boxes: [{ center: [0, 0, 10], half: [10, 10, 1],
    axis_x: [1, 0, 0], axis_y: [0, 1, 0], axis_z: [0, 0, 1] }] };
  const hit = Buffer.alloc(width * height * 16), material = Buffer.alloc(width * height * 8);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const x = pixel % width, y = Math.floor(pixel / width), floor = y >= 4;
    const d = [(x + .5 - width / 2) / height * Math.tan(Math.PI / 6),
      -(y + .5 - height / 2) / height * Math.tan(Math.PI / 6), 1];
    const n = Math.hypot(...d), distance = rayBoxDistance([0, 0, 0], d.map(v => v / n), geometry.boxes[0]);
    hit.writeFloatLE(floor ? 1 : 0, pixel * 16 + 4);
    hit.writeFloatLE(floor ? 0 : -1, pixel * 16 + 8);
    hit.writeFloatLE(distance, pixel * 16 + 12);
    material.writeUInt16LE(0x3800, pixel * 8); // roughness .5
    material.writeUInt16LE(floor ? 0x3c00 : 0, pixel * 8 + 4);
    material.writeUInt16LE(0xbc00, pixel * 8 + 6); // sphereId -1
  }
  return { frame, geometry, hit, material, width, height };
}

test('counts distinct floor and box pixels and reports spread-out metric CPU witnesses', () => {
  const report = summarizeIndirectPrimaryWitnesses(synthetic());
  assert.equal(report.passed, true);
  assert.equal(report.floorPixels, 64); assert.equal(report.housePixels, 64);
  assert.equal(report.checkedHousePixels, 16); assert.equal(report.matchedHousePixels, 16);
  assert.equal(new Set(report.witnesses.map(w => w.pixel)).size, 16);
  assert.equal(report.witnesses[0].pixel, 0); assert.equal(report.witnesses.at(-1).pixel, 63);
  for (const w of report.witnesses) {
    assert.equal(w.hitByteOffset, w.pixel * 16); assert.equal(w.materialByteOffset, w.pixel * 8);
    assert.ok(w.error < .00001); assert.equal(w.boxIndex, 0);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});

test('terrain-only, house-only, wrong normals and exactly 50 house pixels fail independently', () => {
  for (const mode of ['terrain', 'house', 'downward', 'fifty']) {
    const data = synthetic();
    for (let p = 0; p < 128; p++) {
      if (mode === 'terrain' || mode === 'fifty' && p >= 50) {
        data.material.writeUInt16LE(0x3c00, p * 8 + 4);
        data.hit.writeFloatLE(1, p * 16 + 4); data.hit.writeFloatLE(0, p * 16 + 8);
      }
      if (mode === 'house') data.material.writeUInt16LE(0, p * 8 + 4);
      if (mode === 'downward' && p >= 64) data.hit.writeFloatLE(-1, p * 16 + 4);
    }
    const report = summarizeIndirectPrimaryWitnesses(data);
    assert.equal(report.passed, false, mode);
    if (mode === 'fifty') assert.equal(report.housePixels, 50);
  }
});

test('changed depths, missing boxes and wrong camera projection cannot pass box witnesses', () => {
  for (const mode of ['depth', 'boxes', 'fov', 'flip']) {
    const data = synthetic();
    if (mode === 'depth') data.hit.writeFloatLE(data.hit.readFloatLE(12) + .031, 12);
    if (mode === 'boxes') data.geometry.boxes = [];
    if (mode === 'fov') data.frame[7] = 90;
    if (mode === 'flip') data.frame[74] = -1;
    assert.equal(summarizeIndirectPrimaryWitnesses(data).passed, false, mode);
  }
});

test('sphere IDs, non-gravity flags and sky misses do not inflate house or floor counts', () => {
  for (const mode of ['sphere', 'flag', 'sky', 'fifty-floor']) {
    const data = synthetic();
    data.geometry.spheres.push({ center: [0, 0, 10], radius: 1 });
    for (let p = 0; p < 128; p++) {
      if (mode === 'sphere' && p < 64) data.material.writeUInt16LE(0, p * 8 + 6);
      if (mode === 'flag' && p >= 64) data.material.writeUInt16LE(0x4000, p * 8 + 4); // character, not body
      if (mode === 'sky') data.hit.writeFloatLE(-1, p * 16 + 12);
      if (mode === 'fifty-floor' && p >= 114) data.material.writeUInt16LE(0x4000, p * 8 + 4);
    }
    const report = summarizeIndirectPrimaryWitnesses(data);
    assert.equal(report.passed, false, mode);
    if (mode === 'sphere') assert.equal(report.housePixels, 0);
    if (mode === 'flag') assert.equal(report.floorPixels, 0);
    if (mode === 'sky') assert.equal(report.skyPixels, 128);
    if (mode === 'fifty-floor') assert.equal(report.floorPixels, 50);
  }
});

test('malformed and nonfinite fields are rejected before classification, including unsampled pixels', () => {
  const mutations = [
    d => { d.hit = d.hit.subarray(16); }, d => { d.material = new Uint8Array(d.material); },
    d => { d.frame = [...d.frame]; }, d => { d.frame[107] = 1; }, d => { d.frame[2] = 1; },
    d => { d.width = 513; }, d => { d.frame[72] = NaN; }, d => { d.frame[7] = 0; },
    d => { d.frame[80] = 1; }, d => { d.geometry.boxes[0].half[0] = NaN; },
    d => { d.geometry.boxes[0].axis_x[0] = 2; },
    d => { d.hit.writeFloatLE(NaN, 127 * 16 + 12); },
    d => { d.material.writeUInt16LE(0x7e00, 127 * 8); },
    d => { d.material.writeUInt16LE(0x7c00, 127 * 8 + 2); },
    d => { d.material.writeUInt16LE(0x3800, 127 * 8 + 4); },
    d => { d.material.writeUInt16LE(0x7e00, 127 * 8 + 6); },
    d => { d.hit.writeFloatLE(0, 127 * 16 + 4); },
    d => { d.material.writeUInt16LE(0, 127 * 8 + 6); }, // non-existent sphere
  ];
  for (const mutate of mutations) { const data = synthetic(); mutate(data); assert.throws(() => summarizeIndirectPrimaryWitnesses(data), TypeError); }
  assert.throws(() => summarizeIndirectPrimaryWitnesses(), TypeError);
});
