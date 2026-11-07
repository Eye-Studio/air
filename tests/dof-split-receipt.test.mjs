import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = new URL('../docs/evidence/', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fixed = {
  extended: [
    [429854, '986970536c0925363c75832948c9e8359ffc59aad700b172f80a7b64d1591027'],
    [2135296, '13a16087a21516adb6398a2eeddc8bfcdaaf42288d87330d0856551e31542a89'],
    [1158598, '18170336044345c1085fbae50a0a735af4b3190c49ef2ddea8e65799d169561a'],
  ],
  paired: [
    [9570, 'bf3370cbe93aa80837251e4e9db2f51a05b831e2c1e91e36fcb4ee61dee3ed68'],
    [15364554, 'a253761410ea17fbe8ace9efc3000e0dd40380dd933e86be8ac64afd9d2748e1'],
    [35994, '42ab70e7826cea58fccf3ed4a6eb5bef84ae5998155ec92b306e74161f6cf33a'],
  ],
};
const read = (kind, file) => readFileSync(new URL(`dof-split-${kind}-20261107/${file}`, root));
function authenticated(kind) {
  ['packet-index.json', 'packets.json.gz', 'report.json'].forEach((file, i) => {
    const bytes = read(kind, file), [size, sha] = fixed[kind][i];
    assert.equal(bytes.length, size); assert.equal(hash(bytes), sha, file);
  });
  const index = JSON.parse(read(kind, 'packet-index.json'));
  const report = JSON.parse(read(kind, 'report.json'));
  // The extended fixture includes full depth/color inputs. Decode it once,
  // with a fixed cap; individual raw packets are not retained a second time.
  const encoded = JSON.parse(gunzipSync(read(kind, 'packets.json.gz'), { maxOutputLength: 256 * 1024 * 1024 }));
  const packet = file => encoded[file] === undefined ? read(kind, file) : Buffer.from(encoded[file], 'base64');
  assert.equal(new Set(index.files.map(p => p.file)).size, index.files.length);
  let total = 0;
  for (const pin of index.files) {
    const bytes = packet(pin.file); total += bytes.length;
    assert.equal(bytes.length, pin.bytes, pin.file); assert.equal(hash(bytes), pin.sha256, pin.file);
  }
  assert.equal(total, kind === 'extended' ? 184689932 : 130155644);
  assert.equal(total, index.totalRawBytes);
  assert.deepEqual(Object.keys(encoded).sort(), index.files.filter(p => p.file.endsWith('.bin')).map(p => p.file).sort());
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
  return { report, packet };
}
function half(word) {
  const e = word >> 10 & 31, m = word & 1023;
  return (word & 32768 ? -1 : 1) * (e === 31 ? (m ? NaN : Infinity) : e === 0 ? m * 2 ** -24 : (1024 + m) * 2 ** (e - 25));
}
function moments(bytes) {
  assert.equal(bytes.length, 20480);
  const channels = [[], [], []];
  for (let p = 0; p < 2560; p++) for (let c = 0; c < 4; c++) {
    const v = half(bytes.readUInt16LE(p * 8 + c * 2));
    assert.ok(Number.isFinite(v) && v >= 0);
    if (c < 3) channels[c].push(v);
  }
  const summarize = values => {
    let mass = 0, x = 0, y = 0;
    values.forEach((v, p) => { mass += v; x += v * (p % 64); y += v * Math.floor(p / 64); });
    if (!mass) return { mass: 0, center: null, second: null };
    const center = [x / mass, y / mass]; let second = 0;
    values.forEach((v, p) => { second += v * ((p % 64 - center[0]) ** 2 + (Math.floor(p / 64) - center[1]) ** 2); });
    return { mass, center, second: second / mass };
  };
  return { red: summarize(channels[0]), green: summarize(channels[1]), blue: summarize(channels[2]) };
}

test('retained split shaders equal current prefilter/reduce/fine/coarse/reconstruct factories', async () => {
  const { ray } = await loadRayTransport('glass');
  const factories = { prefilter: 'createRayDofCoherentPrefilterWGSL', reduce: 'createRayDofCoherentReduceWGSL',
    gather: 'createRayDofSplitGatherWGSL', coarseGather: 'createRayDofSplitCoarseGatherWGSL', reconstruct: 'createRayDofSplitReconstructWGSL' };
  for (const kind of ['extended', 'paired']) {
    const reportBytes = read(kind, 'report.json'); assert.equal(hash(reportBytes), fixed[kind][2][1]);
    const report = JSON.parse(reportBytes);
    for (const [id, factory] of Object.entries(factories)) {
      const code = ray[factory](), key = kind === 'extended' ? 'coherent-' + id : id;
      assert.equal(code, read(kind, key + '.wgsl').toString());
      assert.equal(hash(code), (kind === 'extended' ? report.sourceHashes : report.sourceSha256)[key]);
    }
  }
});

test('1280 authenticated packets retain independent RGB moments, 16 phases and all 32 transition pairs', () => {
  const { report, packet } = authenticated('extended');
  assert.equal(report.variant, 'split'); assert.equal(report.suite, 'extended'); assert.equal(report.phaseCount, 16);
  const radii = [.5002, 2, 4, 5, 5.99, 6.01, 7, 8, 12, 24];
  assert.deepEqual(report.smallRadii, radii); assert.equal(report.results.length, 1280);
  const rows = new Map();
  let filledDiscs = 0;
  for (const row of report.results) {
    const id = `${row.kind}/${row.phase}/${row.mixed}/${row.smallRadius}/${row.variant}`;
    assert.ok(!rows.has(id));
    assert.ok(['near', 'far'].includes(row.kind)); assert.ok(Number.isInteger(row.phase) && row.phase >= 0 && row.phase < 16);
    assert.ok(radii.includes(row.smallRadius)); assert.equal(typeof row.mixed, 'boolean');
    assert.ok(['old', 'coherent'].includes(row.variant));
    const bytes = packet(`${row.label}-${row.variant}.bin`);
    const value = moments(bytes);
    assert.deepEqual(value.red, row.red); assert.deepEqual(value.blue, row.blue); assert.equal(value.green.mass, 0);
    rows.set(id, value);
    const expected = [(60 + row.phase % 4) / 2 - .25, (40 + Math.floor(row.phase / 4)) / 2 - .25];
    assert.deepEqual(row.expectedCenter, expected);
    if (row.variant === 'coherent') {
      assert.ok(value.red.mass > 0);
      if (row.smallRadius >= 2) {
        assert.ok(Math.abs(value.red.mass - 2) < .02);
        value.red.center.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < .08));
        assert.ok(value.red.second >= row.smallRadius ** 2 / 8 - .3 && value.red.second < row.smallRadius ** 2 / 8 + 2.5);
      }
      if (row.smallRadius === 2) assert.ok(value.red.second < 1);
      if (row.mixed) assert.ok(value.blue.second > 60 && value.blue.second < 80);
      if (row.mixed && row.smallRadius === 2) {
        // Blue is an independent radius24 impulse. The neighbor is phase xor1
        // in full-pixel coordinates, not the red impulse's expected center.
        const bluePhase = row.phase ^ 1;
        const center = [(60 + bluePhase % 4) / 2 - .25, (40 + Math.floor(bluePhase / 4)) / 2 - .25];
        const interior = [];
        for (let y = 0; y < 40; y++) for (let x = 0; x < 64; x++) {
          if ((x - center[0]) ** 2 + (y - center[1]) ** 2 <= 6 ** 2) {
            const density = half(bytes.readUInt16LE((y * 64 + x) * 8 + 4));
            assert.ok(density > 0, `${row.label}: interior hole at ${x},${y}`);
            interior.push(density);
          }
        }
        assert.ok(interior.length > 100);
        const mean = interior.reduce((a, b) => a + b, 0) / interior.length;
        const expectedDensity = 2 / (Math.PI * 12 ** 2);
        assert.ok(mean / expectedDensity > .8 && mean / expectedDensity < 1.2, `${row.label}: interior density`);
        assert.ok(Math.min(...interior) / mean > .8 && Math.max(...interior) / mean < 1.2, `${row.label}: non-flat interior`);
        const centerDensity = half(bytes.readUInt16LE((Math.round(center[1]) * 64 + Math.round(center[0])) * 8 + 4));
        assert.ok(centerDensity / mean > .8, `${row.label}: dark center`);
        filledDiscs++;
      }
    }
  }
  assert.equal(filledDiscs, 32);
  for (const kind of ['near', 'far']) for (let phase = 0; phase < 16; phase++) for (const r of radii) {
    assert.deepEqual(rows.get(`${kind}/${phase}/true/${r}/coherent`).red, rows.get(`${kind}/${phase}/false/${r}/coherent`).red);
    if (r >= 2) assert.ok(rows.get(`${kind}/${phase}/true/${r}/old`).red.second > 60);
  }
  const continuity = [];
  for (const kind of ['near', 'far']) for (let phase = 0; phase < 16; phase++) {
    const bytes = ['5p99', '6p01'].map(r => packet(`${kind}-phase${phase}-mixed-r${r}-coherent.bin`));
    let l1 = 0;
    for (let p = 0; p < 2560; p++) l1 += Math.abs(half(bytes[0].readUInt16LE(p * 8)) - half(bytes[1].readUInt16LE(p * 8)));
    const normalizedL1 = l1 / 2; assert.ok(normalizedL1 < .02);
    continuity.push({ kind, phase, normalizedL1 });
  }
  assert.deepEqual(continuity, report.continuity);
});

test('paired GPU timestamps and raw A/B/A images independently reproduce the limited component gate', () => {
  const { report, packet } = authenticated('paired'), paired = report.pairedTiming;
  assert.equal(report.fixtureMode, 'paired'); assert.equal(report.gatherVariant, 'split');
  assert.equal(report.width, 960); assert.equal(report.height, 544); assert.equal(report.visualQualityAccepted, false);
  assert.equal(paired.warmupFramesPerCohort, 32); assert.equal(paired.measuredFramesPerCohort, 12);
  assert.deepEqual(paired.cohorts.map(c => c.id), ['control-before', 'split', 'control-after']);
  const medians = [];
  for (const cohort of paired.cohorts) {
    const bytes = packet(cohort.packet.file); assert.equal(bytes.length, 44 * 256); assert.equal(cohort.rows.length, 44);
    const measured = [];
    for (let i = 0; i < 44; i++) {
      const a = bytes.readBigUInt64LE(i * 256), b = bytes.readBigUInt64LE(i * 256 + 8);
      assert.ok(b > a && b - a < 120000000000n);
      const gpuMs = Number(b - a) / 1e6;
      assert.deepEqual(cohort.rows[i], { index: i, warmup: i < 32, gpuMs });
      if (i >= 32) measured.push(gpuMs);
    }
    measured.sort((a, b) => a - b);
    const median = (measured[5] + measured[6]) / 2;
    assert.equal(median, cohort.medianGpuMs); assert.equal(measured[11], cohort.p95GpuMs); medians.push(median);
  }
  const [before, candidate, after] = medians, drift = Math.abs(after - before) / ((after + before) / 2);
  assert.equal(paired.controlDrift, drift); assert.equal(paired.stable, drift <= .05);
  assert.equal(paired.speedGate, drift <= .05 && candidate <= .8 * Math.min(before, after)); assert.equal(paired.speedGate, true);
  const images = ['control-before', 'split', 'control-after'].map(id => packet(`paired-${id}-final.bin`));
  images.forEach(b => assert.equal(b.length, 960 * 544 * 8));
  assert.deepEqual(images[0], images[2]); assert.equal(paired.exactControlImages, true);
  let sum = 0, maximum = 0;
  for (let p = 0; p < 960 * 544; p++) for (let c = 0; c < 3; c++) {
    const a = half(images[0].readUInt16LE(p * 8 + c * 2)), b = half(images[1].readUInt16LE(p * 8 + c * 2));
    assert.ok(Number.isFinite(a) && Number.isFinite(b)); const d = Math.abs(a - b); sum += d; maximum = Math.max(maximum, d);
  }
  assert.deepEqual(paired.splitImageDelta, { meanAbsolute: sum / (960 * 544 * 3), maximumAbsolute: maximum });
  assert.ok(maximum > 0); assert.equal(paired.imageEquivalenceAccepted, false);
  assert.match(paired.scope, /excludes reactive masks\/motion, not game FPS/);
});
