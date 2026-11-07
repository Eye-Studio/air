import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { geometricHit, imageError } from '../tools/aperture-frame-reference.mjs';

const root = new URL('../docs/evidence/aperture-frame-20261107/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
const sha = b => createHash('sha256').update(b).digest('hex');
async function artifact(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const stored = await readFile(new URL(pin.file, root));
  assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const bytes = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
}
const report = JSON.parse(await artifact('report.json'));
const [W, H] = report.size, components = W * H * 4;
const hdr = bytes => Float64Array.from({ length: components }, (_, i) => decodeHalf(bytes.readUInt16LE(i * 2)));
const f64 = bytes => Float64Array.from({ length: components }, (_, i) => bytes.readDoubleLE(i * 8));

test('fresh optical frame receipt pins raw artifacts and current sources modulo checkout line endings', async () => {
  assert.equal(Object.keys(index.artifacts).length, 47); assert.equal(Object.keys(index.sources).length, 9);
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await artifact(name); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
  }
  for (const [file, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)), current = await readFile(new URL('../' + file, import.meta.url));
    assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    assert.equal(current.toString('utf8').replaceAll('\r\n', '\n'), saved.toString('utf8').replaceAll('\r\n', '\n'), file);
  }
});

test('reference HDR mean is independently reproducible from every retained per-lens radiance frame', async () => {
  for (const count of [16, 256]) {
    const raw = await artifact(`reference${count}-sample-hdr.bin`), actual = f64(await artifact(`reference${count}-mean-f64.bin`));
    const pitch = Math.ceil(W * 8 / 256) * 256, stride = pitch * H, expected = new Float64Array(components);
    assert.equal(raw.length, stride * count);
    for (let s = 0; s < count; s++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++) {
      const value = decodeHalf(raw.readUInt16LE(s * stride + y * pitch + x * 8 + c * 2));
      assert.ok(Number.isFinite(value)); if (c === 3) assert.equal(value, 1);
      expected[(y * W + x) * 4 + c] += value / count;
    }
    assert.deepEqual(actual, expected);
  }
});

test('whole-image parity and finite-quadrature errors reproduce without claiming visual or FPS acceptance', async () => {
  const sampled16 = hdr(await artifact('sampled16-hdr.bin')), sampled64 = hdr(await artifact('sampled64-hdr.bin'));
  const reference16 = f64(await artifact('reference16-mean-f64.bin')), reference256 = f64(await artifact('reference256-mean-f64.bin'));
  const split = hdr(await artifact('split-hdr.bin'));
  assert.deepEqual(imageError(sampled16, reference16), report.sameSample);
  assert.deepEqual(imageError(sampled16, reference256), report.convergence16);
  assert.deepEqual(imageError(sampled64, reference256), report.convergence64);
  assert.deepEqual(imageError(split, reference256), report.splitError);
  assert.ok(report.sameSample.maximum < .004);
  assert.ok(report.convergence64.mean < report.convergence16.mean);
  assert.ok(report.splitError.mean > report.convergence16.mean);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
});

test('shared primary sphere identities and finite-floor distances match the independent geometric oracle', async () => {
  const hit0 = await artifact('geometry-hit0.bin'), hit2 = await artifact('geometry-hit2.bin');
  const lenses = JSON.parse((await artifact('reference16-lens.json')).toString()), lens = lenses[0];
  let witnesses = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, expected = geometricHit(x, y, lens);
    const id = decodeHalf(hit2.readUInt16LE(p * 8 + 6)), distance = hit0.readFloatLE(p * 16 + 12);
    assert.ok(Math.abs(distance - expected.distance) < .001 + .001 * Math.abs(expected.distance));
    assert.equal(id, expected.object >= 0 && expected.object < 3 ? expected.object : -1);
    if (id >= 0) witnesses++;
  }
  assert.equal(witnesses, report.geometryWitnesses); assert.equal(report.geometryMismatches, 0);
});

test('saved previews are the same fixed display transform of retained linear HDR', async () => {
  for (const name of ['sharp', 'sampled16', 'sampled64', 'split', 'reference256']) {
    const values = name === 'reference256' ? f64(await artifact(name + '-mean-f64.bin')) : hdr(await artifact(name + '-hdr.bin'));
    const png = PNG.sync.read(await artifact(name + '.png')); assert.equal(png.width, W); assert.equal(png.height, H);
    for (let p = 0; p < W * H; p++) {
      for (let c = 0; c < 3; c++) {
        const v = Math.max(0, values[p * 4 + c]), mapped = v / (1 + v);
        const srgb = mapped <= .0031308 ? 12.92 * mapped : 1.055 * mapped ** (1 / 2.4) - .055;
        assert.equal(png.data[p * 4 + c], Math.round(srgb * 255));
      }
      assert.equal(png.data[p * 4 + 3], 255);
    }
  }
});
