import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const base = new URL('../docs/evidence/dof-coherent-mixed-20261107/', import.meta.url);
const read = file => readFileSync(new URL(file, base));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = {
  'packet-index.json': [23191, 'fff237d4067eb85e6e0dd94c41c730f6273ba6d5b6abdbdb6fd1d237baf51a0e'],
  'packets.json.gz': [61077, '6af615ed5de54b1f5938617682c8635445212c8cf3f5adf31260b8f453925f33'],
  'report.json': [59415, 'a05e3cbdb5ca8258b082f39bfcfbc6990a2e71e2d8942dbbbb4c381ac1dddd06'],
};
for (const [file, [size, digest]] of Object.entries(pins)) {
  assert.equal(read(file).length, size); assert.equal(hash(read(file)), digest, file);
}
const index = JSON.parse(read('packet-index.json'));
const report = JSON.parse(read('report.json'));
const encoded = JSON.parse(gunzipSync(read('packets.json.gz'), { maxOutputLength: 16 * 1024 * 1024 }));
const packets = new Map(Object.entries(encoded).map(([name, data]) => [name, Buffer.from(data, 'base64')]));
const half = word => {
  const sign = word & 32768 ? -1 : 1, exponent = (word >> 10) & 31, mantissa = word & 1023;
  return sign * (exponent === 31 ? (mantissa ? NaN : Infinity) : exponent === 0
    ? mantissa * 2 ** -24 : (1024 + mantissa) * 2 ** (exponent - 25));
};
function moments(bytes, channel) {
  assert.equal(bytes.length, 64 * 40 * 8);
  let mass = 0, x = 0, y = 0;
  const values = [];
  for (let p = 0; p < 64 * 40; p++) {
    for (let c = 0; c < 4; c++) assert.ok(Number.isFinite(half(bytes.readUInt16LE(p * 8 + c * 2))));
    const v = half(bytes.readUInt16LE(p * 8 + channel * 2));
    assert.ok(v >= 0); values.push(v); mass += v; x += v * (p % 64); y += v * Math.floor(p / 64);
  }
  assert.ok(mass > 0);
  const center = [x / mass, y / mass];
  let second = 0;
  values.forEach((v, p) => { second += v * ((p % 64 - center[0]) ** 2 + (Math.floor(p / 64) - center[1]) ** 2); });
  return { mass, center, second: second / mass };
}
const decoded = new Map();

test('fixed archive/index pins authenticate every retained packet and source extent', () => {
  assert.equal(packets.size, 129);
  assert.equal(new Set(index.files.map(p => p.file)).size, index.files.length);
  let total = 0;
  for (const pin of index.files) {
    const bytes = packets.get(pin.file) ?? read(pin.file);
    assert.equal(bytes.length, pin.bytes, pin.file); assert.equal(hash(bytes), pin.sha256, pin.file);
    total += bytes.length;
  }
  assert.equal(total, 9256386); assert.equal(total, index.totalRawBytes);
  assert.deepEqual([...packets.keys()].sort(), index.files.filter(p => p.file.endsWith('.bin')).map(p => p.file).sort());
});

test('all six archived shader sources equal current factory output exactly', async () => {
  const { ray } = await loadRayTransport('glass');
  const factories = {
    'coherent-prefilter': 'createRayDofCoherentPrefilterWGSL', 'coherent-reduce': 'createRayDofCoherentReduceWGSL',
    'coherent-gather': 'createRayDofCoherentGatherWGSL', 'old-prefilter': 'createRayDofLayerPrefilterWGSL',
    'old-reduce': 'createRayDofReduceWGSL', 'old-gather': 'createRayDofAreaGatherWGSL',
  };
  for (const [id, factory] of Object.entries(factories)) {
    const source = ray[factory]();
    assert.equal(source, read(id + '.wgsl').toString()); assert.equal(hash(source), report.sourceHashes[id]);
  }
});

test('independent half decoding reproduces all 64 packet moments and scoped status', () => {
  assert.equal(report.results.length, 64);
  for (const row of report.results) {
    const key = `${row.label}-${row.variant}`;
    assert.ok(!decoded.has(key));
    const bytes = packets.get(key + '.bin');
    const value = { red: moments(bytes, 0), blue: moments(bytes, 2) };
    assert.deepEqual(value.red, row.red, key); assert.deepEqual(value.blue, row.blue, key);
    decoded.set(key, value);
  }
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
});

test('near/far four-phase normal and faint footprints are neighbor-invariant; old control broadens', () => {
  // Recompute locally so this test does not depend on test execution order.
  const get = (prefix, variant) => {
    const bytes = packets.get(`${prefix}-${variant}.bin`);
    return { red: moments(bytes, 0), blue: moments(bytes, 2) };
  };
  for (const kind of ['near', 'far']) for (let phase = 0; phase < 4; phase++) for (const strength of ['normal', 'faint']) {
    const prefix = `${kind}-phase${phase}`;
    const same = get(`${prefix}-same-${strength}`, 'coherent');
    const mixed = get(`${prefix}-mixed-${strength}`, 'coherent');
    assert.deepEqual(mixed.red, same.red);
    assert.ok(same.red.mass > 0 && same.red.second < 1);
    assert.ok(mixed.blue.second > 60 && mixed.blue.second < 80);
    if (strength === 'normal') {
      assert.ok(Math.abs(same.red.mass - 2) < .02);
      const expected = [29.75 + (phase & 1) * .5, 19.75 + (phase >> 1) * .5];
      same.red.center.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < .08));
      assert.ok(get(`${prefix}-mixed-normal`, 'old').red.second > 60);
      assert.ok(get(`${prefix}-same-normal`, 'old').red.second < 1);
    }
    // Faint .5002 is an HDR positive-coverage witness, not an exact continuous
    // centroid/energy claim after final RGBA16 storage or a performance gate.
  }
});
