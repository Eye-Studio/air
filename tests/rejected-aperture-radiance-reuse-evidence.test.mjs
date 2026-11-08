import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';

const W = 512, H = 320, N = W * H, SAMPLES = 64;
const roots = Object.fromEntries(['downward', 'authored'].map(label => [label, createOpticalEvidenceReader(
  new URL(`../docs/evidence/dof-radiance-reuse-rejected-20261108/${label}/`, import.meta.url))]));
const load = async (label, name) => (await roots[label]).readArtifact(name);
const report = async label => JSON.parse(await load(label, 'report.json'));
const median = v => { const s = [...v].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

for (const label of ['downward', 'authored']) {
  test(`${label}: every raw/stored hash authenticates and rejected scope/resources remain explicit`, async () => {
    const archive = await roots[label], r = await report(label);
    for (const name of Object.keys(archive.index.artifacts)) await load(label, name);
    for (const path of Object.keys(archive.index.sources ?? {})) await archive.readSource(path);
    for (const [name, pin] of Object.entries(r.pins)) {
      const retained = archive.index.artifacts[name]; assert.ok(retained, name);
      for (const field of ['bytes', 'sha256', 'storedBytes', 'storedSha256']) assert.equal(retained[field], pin[field]);
    }
    assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
    assert.equal(r.width, W); assert.equal(r.height, H); assert.equal(r.samples, SAMPLES); assert.equal(r.records.length, SAMPLES);
    for (const flag of ['qualityAccepted', 'ordinaryAccepted', 'performanceAccepted']) assert.equal(r[flag], false);
    assert.match(r.scope, /Approximate/); assert.match(r.scope, /not frame FPS/);
    assert.equal(r.hostAfter.resources, 0); assert.equal(r.hostAfter.transport.recordBytes, 0);
    assert.equal(r.hostAfter.inputs.bytes, 0); assert.equal(r.transportAfter.recordBytes, 0); assert.equal(r.backgroundAfter.recordBytes, 0);
  });

  test(`${label}: three saved samples rederive errors, exact fallback/alpha and rejected agreement`, async () => {
    const r = await report(label); let toleranceFailures = 0;
    for (const sample of [0, 31, 63]) {
      const candidate = await load(label, `sample${sample}-candidate.bin`), reference = await load(label, `sample${sample}-reference.bin`);
      const mask = await load(label, `sample${sample}-mask.bin`), record = r.records[sample];
      assert.equal(candidate.length, N * 8); assert.equal(reference.length, N * 8); assert.equal(mask.length, N / 16);
      let fallbackTiles = 0, squared = 0, maxError = 0, changed = 0;
      for (let tile = 0; tile < N / 64; tile++) { const bit = mask.readUInt32LE(tile * 4); assert.ok(bit === 0 || bit === 1); fallbackTiles += bit; }
      assert.ok(fallbackTiles > 0 && fallbackTiles < N / 64, 'both reuse and fallback actually execute');
      for (let p = 0; p < N; p++) {
        const offset = p * 8, tile = Math.floor(Math.floor(p / W) / 8) * (W / 8) + Math.floor(p % W / 8);
        assert.equal(candidate.readUInt16LE(offset + 6), reference.readUInt16LE(offset + 6));
        assert.ok(Number.isFinite(decodeHalf(candidate.readUInt16LE(offset + 6))));
        if (mask.readUInt32LE(tile * 4)) assert.deepEqual(candidate.subarray(offset, offset + 8), reference.subarray(offset, offset + 8));
        for (let c = 0; c < 3; c++) {
          const a = decodeHalf(candidate.readUInt16LE(offset + c * 2)), b = decodeHalf(reference.readUInt16LE(offset + c * 2));
          assert.ok(Number.isFinite(a) && Number.isFinite(b));
          const d = Math.abs(a - b); squared += d * d; maxError = Math.max(maxError, d); changed += d > .01;
          // Diagnostic strict-reference agreement, not a newly admitted quality gate.
          toleranceFailures += d > .004 + .004 * Math.abs(b);
        }
      }
      assert.equal(record.sample, sample); assert.equal(record.fallbackTiles, fallbackTiles);
      assert.equal(record.cachedTiles, N / 64 - fallbackTiles);
      assert.equal(record.rmse, Math.sqrt(squared / (N * 3))); assert.equal(record.maxError, maxError);
      assert.equal(record.componentsOverPoint01, changed);
      assert.ok(changed > 0 && record.rmse > 0);
    }
    assert.ok(toleranceFailures > 0, 'saved samples fail strict canonical-reference agreement');
    assert.deepEqual(await load(label, 'poison-control.bin'), await load(label, 'sample63-reference.bin'));
  });

  test(`${label}: 128 raw intervals reproduce reports and fail cost direction without speed admission`, async t => {
    const r = await report(label), times = await load(label, 'times.bin'); assert.equal(times.length, SAMPLES * 32);
    const candidate = [], reference = []; let previous = 0n;
    for (let s = 0; s < SAMPLES; s++) {
      const values = [];
      for (let kind = 0; kind < 2; kind++) {
        const at = s * 32 + kind * 16, start = times.readBigUInt64LE(at), end = times.readBigUInt64LE(at + 8);
        assert.ok(start >= previous && end > start && end - start < 120000000000n); previous = end;
        values.push(Number(end - start) / 1e6);
      }
      assert.equal(r.records[s].sample, s);
      assert.equal(values[0], r.records[s].candidateMs); assert.equal(values[1], r.records[s].referenceMs);
      candidate.push(values[0]); reference.push(values[1]);
    }
    const medians = [median(candidate.slice(8)), median(reference.slice(8))];
    assert.ok(medians[0] > medians[1], 'candidate is slower in this retained paired sequence');
    t.diagnostic(JSON.stringify({ warmEightMediansMs: medians, performanceAccepted: false,
      scope: 'Incremental sampled work excludes cache creation. Not A/B/A or game FPS.' }));
  });

  test(`${label}: retained 64-sample means are finite and produce HDR-tone PNGs, not independently rebuilt from three samples`, async () => {
    for (const kind of ['candidate', 'reference']) {
      const mean = await load(label, `mean-${kind}.bin`), png = PNG.sync.read(await load(label, `${kind}.png`));
      assert.equal(mean.length, N * 16); assert.equal(png.width, W); assert.equal(png.height, H);
      let maximum = 0;
      for (let p = 0; p < N; p++) {
        for (let c = 0; c < 3; c++) {
          const value = mean.readFloatLE(p * 16 + c * 4); assert.ok(Number.isFinite(value) && value >= 0); maximum = Math.max(maximum, value);
          const encoded = Math.pow(Math.max(value / (value + 1), 0), .4545);
          // Adjacent UNORM8 bins allow F32/pow/store rounding versus binary64.
          assert.ok(Math.abs(png.data[p * 4 + c] - Math.round(Math.min(1, encoded) * 255)) <= 1);
        }
        assert.equal(mean.readFloatLE(p * 16 + 12), 1); assert.equal(png.data[p * 4 + 3], 255);
      }
      assert.ok(maximum > 1, 'retained source is genuinely HDR');
    }
    // Only samples 0/31/63 are retained. The complete means and all other
    // per-sample errors were checked live, not independently reconstructed here.
    assert.match((await load(label, 'display.wgsl')).toString(), /displayTransfer\(textureLoad/);
  });
}

test('both views retain the same rejected factory offline, with no shipping factory dependency', async () => {
  const name = 'source-shaders__webgpu__aperture-radiance-reuse.mjs.txt';
  assert.deepEqual(await load('downward', name), await load('authored', name));
  assert.deepEqual(await load('downward', 'reuse.wgsl'), await load('authored', 'reuse.wgsl'));
  for (const label of ['downward', 'authored']) {
    const archived = (await load(label, name)).toString();
    assert.match(archived, /export function createApertureRadianceReuseWGSL/);
    assert.match(archived, /Approximate current-frame HDR reuse candidate/);
    assert.match(archived, /reusePlaneCompatible/);
  }
});
