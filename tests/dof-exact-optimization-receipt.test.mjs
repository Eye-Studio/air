import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const hash = b => createHash('sha256').update(b).digest('hex');
const root = new URL('../', import.meta.url);
const pins = {
  'unrolled-mixed': ['5a81b5720adbe14ef6a488391f574e7cd1a83c8e387fc527299286e4cd5e7511', '6af615ed5de54b1f5938617682c8635445212c8cf3f5adf31260b8f453925f33', 'e637a997511255243ff8117cf787c3a0257315715caa54e40ba4351887a41c65'],
  'tiled-mixed': ['f1f724063a1f93958fb3fe65db926cbb965691ee556706fdaf0655e3c529c2d5', '6af615ed5de54b1f5938617682c8635445212c8cf3f5adf31260b8f453925f33', '78b00347ba401accab11fe5beea613d3ad82cb670dbe77d71d7adf29a05e0f4d'],
  'unrolled-cost': ['7e318bd8563c0598a42587340ef795db591f0bd06378e5118b2630512abe2086', '8e4a063644e37d421ee54c4a9752a277fecdbd07978f37f618faaa000809adba', '117e4202b69d687cb8115274fdb99c91c89738a3f7e82b96da8d7c0fb37016b5'],
  'tiled-cost': ['f62b5010636e933fe3400aef5dc30251b57cad111c7d66a62824e018f74b7614', '3a81c95f52944418e16533f04406d3cd4807a5a895d44cef14633c11e4b9d95e', '79ad197bfd15c4150eb6c2e2d134f9519715d18145f248f0cd1de1a5588611ed'],
};
function receipt(name) {
  const base = new URL(`docs/evidence/dof-${name}-20261107/`, root);
  const read = file => readFileSync(new URL(file, base));
  ['packet-index.json', 'packets.json.gz', 'report.json'].forEach((f, i) => assert.equal(hash(read(f)), pins[name][i], name + '/' + f));
  const index = JSON.parse(read('packet-index.json')), report = JSON.parse(read('report.json'));
  const encoded = JSON.parse(gunzipSync(read('packets.json.gz'), { maxOutputLength: 192 * 1024 * 1024 }));
  const packet = file => encoded[file] === undefined ? read(file) : Buffer.from(encoded[file], 'base64');
  assert.equal(new Set(index.files.map(p => p.file)).size, index.files.length);
  let total = 0;
  for (const pin of index.files) {
    const b = packet(pin.file); total += b.length;
    assert.equal(b.length, pin.bytes, pin.file); assert.equal(hash(b), pin.sha256, pin.file);
  }
  assert.equal(total, index.totalRawBytes);
  assert.deepEqual(Object.keys(encoded).sort(), index.files.filter(p => p.file.endsWith('.bin')).map(p => p.file).sort());
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
  return { report, packet };
}
function moments(b, channel) {
  assert.equal(b.length, 20480);
  const values = []; let mass = 0, x = 0, y = 0;
  for (let p = 0; p < 2560; p++) {
    const word = b.readUInt16LE(p * 8 + channel * 2), e = word >> 10 & 31, m = word & 1023;
    assert.ok(!(word & 32768) && e !== 31);
    const v = e ? (1024 + m) * 2 ** (e - 25) : m * 2 ** -24;
    values.push(v); mass += v; x += v * (p % 64); y += v * Math.floor(p / 64);
  }
  assert.ok(mass > 0); const center = [x / mass, y / mass]; let second = 0;
  values.forEach((v, p) => { second += v * ((p % 64 - center[0]) ** 2 + (Math.floor(p / 64) - center[1]) ** 2); });
  return { mass, center, second: second / mass };
}
for (const variant of ['unrolled', 'tiled']) test(`${variant}: authenticated 64 quality controls preserve source-specific moments`, () => {
  const { report, packet } = receipt(variant + '-mixed');
  assert.equal(report.variant, variant); assert.equal(report.results.length, 64);
  const baselineArchive = readFileSync(new URL('docs/evidence/dof-coherent-mixed-20261107/packets.json.gz', root));
  assert.equal(hash(baselineArchive), pins['unrolled-mixed'][1]);
  const baseline = JSON.parse(gunzipSync(baselineArchive, { maxOutputLength: 16 * 1024 * 1024 }));
  const rows = new Map(); let compared = 0;
  for (const row of report.results) {
    const file = `${row.label}-${row.variant}.bin`, bytes = packet(file);
    const value = { red: moments(bytes, 0), blue: moments(bytes, 2) };
    assert.deepEqual(value.red, row.red); assert.deepEqual(value.blue, row.blue);
    assert.ok(!rows.has(file)); rows.set(file, value);
    if (row.variant === 'coherent') {
      if (variant === 'unrolled') { assert.deepEqual(bytes, Buffer.from(baseline[file], 'base64')); compared++; }
      assert.ok(value.red.second < 1);
      if (row.smallRadius === 2) {
        assert.ok(Math.abs(value.red.mass - 2) < .02);
        const expected = [29.75 + (row.phase & 1) * .5, 19.75 + (row.phase >> 1) * .5];
        value.red.center.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < .08));
      }
      if (row.mixed) assert.ok(value.blue.second > 60 && value.blue.second < 80);
    }
  }
  if (variant === 'unrolled') assert.equal(compared, 32);
  for (const kind of ['near', 'far']) for (let phase = 0; phase < 4; phase++) for (const strength of ['normal', 'faint']) {
    const prefix = `${kind}-phase${phase}`;
    assert.deepEqual(rows.get(`${prefix}-mixed-${strength}-coherent.bin`).red, rows.get(`${prefix}-same-${strength}-coherent.bin`).red);
    if (strength === 'normal') assert.ok(rows.get(`${prefix}-mixed-normal-old.bin`).red.second > 60);
  }
});

for (const variant of ['unrolled', 'tiled']) test(`${variant}: full-chain timestamp receipts remain cost-rejected, not speed rankings`, () => {
  const { report, packet } = receipt(variant + '-cost');
  assert.equal(report.visualQualityAccepted, false); assert.equal(report.gatherVariant, variant);
  assert.equal(report.fixtureMode, 'cost'); assert.equal(report.width, 960); assert.equal(report.height, 544);
  assert.equal(report.batchTiming.discardedWarmupFrames, 2); assert.equal(report.batchTiming.measuredFrames, 8);
  assert.match(report.batchTiming.scope, /not FPS/);
  assert.equal(report.batchTiming.modes.length, 3);
  for (const mode of report.batchTiming.modes) {
    const bytes = packet(mode.packet.file); assert.equal(bytes.length, 2560);
    const measured = [];
    for (let i = 0; i < 10; i++) {
      const begin = bytes.readBigUInt64LE(i * 256), end = bytes.readBigUInt64LE(i * 256 + 8);
      assert.ok(end > begin); const ms = Number(end - begin) / 1e6;
      assert.equal(ms, mode.rows[i].gpuMs); assert.equal(mode.rows[i].warmup, i < 2);
      if (i >= 2) measured.push(ms);
    }
    const sorted = measured.toSorted((a, b) => a - b);
    assert.equal((sorted[3] + sorted[4]) / 2, mode.medianGpuMs); assert.equal(sorted[7], mode.p95GpuMs);
    // Explicitly retain within-batch drift: these are not paired A/B/A or
    // distinct algorithms by UI mode, and cannot establish a speed ranking.
    if (mode.mode === 1) assert.ok(Math.abs(measured.at(-1) - measured[0]) / measured[0] > .05);
  }
});

test('rejected factories are absent from shipping modules; replay tools use archived WGSL', () => {
  const forbidden = /createRayDofCoherent(?:Unrolled|Tiled)GatherWGSL|ray-dof-coherent-tiled\.js/;
  for (const file of ['shaders/webgpu/ray-dof-coherent.js', 'env/browser/modules.mjs', 'rhi/webgpu.js', 'native/tools/assemble-shaders.mjs', 'native/build.rs'])
    assert.doesNotMatch(readFileSync(new URL(file, root), 'utf8'), forbidden, file);
  assert.equal(existsSync(new URL('shaders/webgpu/ray-dof-coherent-tiled.js', root)), false);
  for (const file of ['tools/dof-coherent-gpu.mjs', 'tools/dof-final-chain-gpu.mjs']) {
    const source = readFileSync(new URL(file, root), 'utf8');
    assert.doesNotMatch(source, /createRayDofCoherent(?:Unrolled|Tiled)GatherWGSL/);
    assert.match(source, /docs\/evidence\//);
  }
});
