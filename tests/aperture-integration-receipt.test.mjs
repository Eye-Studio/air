import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { packApertureIntegrationFrame } from '../engine/render/aperture-integration-frame.mjs';

const root = new URL('../docs/evidence/aperture-integration-20261107/', import.meta.url);
const read = file => readFile(new URL(file, root));
const report = JSON.parse(await read('gpu/report.json')), index = JSON.parse(await read('index.json'));
const half = (bytes, p, c) => decodeHalf(bytes.readUInt16LE(p * 8 + c * 2));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('optical integration authenticates133 retained files and four current source snapshots', async () => {
  assert.equal(index.files.length, 133); assert.equal(index.sources.length, 4);
  assert.equal(new Set(index.files.map(p => p.file)).size, 133);
  for (const pin of index.files) {
    assert.doesNotMatch(pin.file, /(?:^|\/)\.\.(?:\/|$)/);
    const bytes = await read(pin.file); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
  }
  for (const pin of index.sources) {
    const current = (await readFile(new URL('../' + pin.path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    assert.equal(current, (await read(pin.file)).toString()); assert.equal(sha(current), pin.sha256);
  }
});

test('GPU and Naga inputs are the same tiny shared kernels, not a second optical implementation', async () => {
  const { ray } = await loadRayTransport('glass'), native = JSON.parse(await read('native/manifest.json'));
  assert.equal(native.records.length, 2); assert.equal(native.frameBytes, 48); assert.equal(native.nagaValidated, true);
  assert.equal(native.runtimeActivated, false); assert.equal(native.gpuExecuted, false);
  for (const r of native.records) {
    assert.equal((await read('gpu/' + r.file)).toString(), ray[r.factory]());
    assert.equal((await read('native/' + r.file)).toString(), ray[r.factory]());
    assert.equal(r.validation.exitCode, 0); assert.equal(r.validation.stderr, '');
    assert.match(r.validation.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
  }
});

test('input provenance, synthetic limits and immutable original alpha are independently checked', async () => {
  const prior = JSON.parse(await read('gpu/prior-report.json'));
  assert.deepEqual(await read('gpu/prior-report.json'), await readFile(new URL('../docs/evidence/aperture-direct-20261107/gpu/report.json', import.meta.url)));
  for (const file of report.inputNames) {
    const source = await read('gpu/' + file); assert.equal(sha(source), prior.pins[file].sha256);
  }
  const original = await read('gpu/original-alpha-stripes.bin'), base = await read('gpu/headlamp-central-sampled-hdr.bin');
  for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) for (let c = 0; c < 4; c++) {
    const byte = (y * 20 + x) * 8 + c * 2;
    assert.equal(original.readUInt16LE(byte), c === 3 ? (x + y) % 2 ? 0x3600 : 0x3900 : base.readUInt16LE(byte));
  }
  for (const r of report.records) {
    assert.deepEqual(await read(`gpu/${r.name}-original-unchanged.bin`), original);
    for (let i = 0; i < 3; i++) {
      const source = await read(`gpu/${r.name}-sample${i}-unchanged.bin`), baseline = await read('gpu/' + report.inputNames[i]);
      for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) for (let c = 0; c < 4; c++) {
        const inside = x >= 3 && x < 16 && y < 9;
        const selected = inside && (r.mask[Math.floor(y / 8) * 2 + Math.floor((x - 3) / 8)] & 1);
        const byte = (y * 20 + x) * 8 + c * 2;
        const expected = inside && !selected ? 0x7e11 : r.halfwordPattern ? r.halfwordPattern[i][c] : baseline.readUInt16LE(byte);
        assert.equal(source.readUInt16LE(byte), expected);
      }
    }
    if (r.name === 'constant-max') assert.deepEqual(r.halfwordPattern, Array.from({ length: 3 }, () => [0x7bff, 0x7bff, 0x7bff, 0x7e11]));
    if (r.name === 'signed-mixed') assert.deepEqual(r.halfwordPattern,
      [[0x7bff, 0xfbff, 0x0c00, 0x7e11], [0x7bff, 0x7bff, 0x0c00, 0x7e11], [0xfbff, 0x7bff, 0x0c00, 0x7e11]]);
  }
});

test('all intermediate F32 means/counts follow arithmetic integration with exact reset/invalid/capacity controls', async () => {
  assert.equal(report.records.length, 9);
  for (const r of report.records) {
    const samples = await Promise.all([0, 1, 2].map(i => read(`gpu/${r.name}-sample${i}-unchanged.bin`)));
    let maximum = 0;
    for (const step of r.snapshots) {
      const bytes = await read('gpu/' + step.file);
      const packet = packApertureIntegrationFrame({ sourceSize: [20, 12], targetSize: r.meanSize,
        inputRect: [3, 0, 13, 9], outputRect: [0, 0, 13, 9], sampleIndex: step.sampleIndex, sampleCount: 3, enabled: r.enabled });
      assert.deepEqual(await read(`gpu/${r.name}-step${step.sampleIndex}-frame.bin`), Buffer.from(packet));
      for (let y = 0; y < r.meanSize[1]; y++) for (let x = 0; x < r.meanSize[0]; x++) for (let c = 0; c < 4; c++) {
        const p = y * r.meanSize[0] + x, byte = p * 16 + c * 4;
        if (!r.enabled || x >= 13 || y >= 9) { assert.equal(bytes.readUInt32LE(byte), 0x7fc0a111); continue; }
        const valid = (r.mask[Math.floor(y / 8) * 2 + Math.floor(x / 8)] & 1) && !r.badOld;
        const expected = c === 3 ? valid ? step.sampleIndex + 1 : 0
          : valid ? samples.slice(0, step.sampleIndex + 1).reduce((s, b) => s + half(b, y * 20 + x + 3, c), 0) / (step.sampleIndex + 1) : 0;
        const actual = bytes.readFloatLE(byte); assert.ok(Number.isFinite(actual));
        assert.ok(Math.abs(actual - expected) <= 8 * 2 ** -23 * Math.max(1, Math.abs(expected)));
        if (c < 3) maximum = Math.max(maximum, Math.abs(actual - expected));
        else assert.equal(actual, expected);
      }
    }
    assert.equal(maximum, r.maximumMeanError);
  }
});

test('resolve preserves original alpha, complete-sample means, byte-exact fallback and output rectangle isolation', async () => {
  const original = await read('gpu/original-alpha-stripes.bin');
  for (const r of report.records) {
    const result = await read(`gpu/${r.name}-resolved.bin`);
    const last = await read('gpu/' + r.snapshots.at(-1).file);
    const samples = await Promise.all([0, 1, 2].map(i => read(`gpu/${r.name}-sample${i}-unchanged.bin`)));
    let completePixels = 0, fallbackPixels = 0;
    for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) {
      const lx = x - 1, ly = y - 2, p = y * 20 + x;
      if (!r.enabled || lx < 0 || lx >= 13 || ly < 0 || ly >= 9) {
        for (let c = 0; c < 4; c++) assert.equal(result.readUInt16LE(p * 8 + c * 2), 0x7e11);
        continue;
      }
      const sourcePixel = ly * 20 + lx + 3;
      const complete = (r.mask[Math.floor(ly / 8) * 2 + Math.floor(lx / 8)] & 1)
        && last.readFloatLE((ly * r.meanSize[0] + lx) * 16 + 12) === 3;
      if (complete) completePixels++; else fallbackPixels++;
      assert.equal(result.readUInt16LE(p * 8 + 6), original.readUInt16LE(sourcePixel * 8 + 6));
      for (let c = 0; c < 3; c++) {
        const word = result.readUInt16LE(p * 8 + c * 2);
        if (!complete) assert.equal(word, original.readUInt16LE(sourcePixel * 8 + c * 2));
        else {
          const expected = samples.reduce((s, b) => s + half(b, sourcePixel, c), 0) / 3;
          const actual = decodeHalf(word); assert.ok(Number.isFinite(actual));
          assert.ok(Math.abs(actual - expected) <= 2 ** -10 * Math.max(Math.abs(expected), 2 ** -14) + 2 ** -24
            + 8 * 2 ** -23 * Math.max(1, Math.abs(expected)));
          if (r.name === 'constant-max') assert.equal(word, 0x7bff);
          if (r.name === 'signed-mixed' && c === 2) assert.equal(word, 0x0c00);
        }
      }
    }
    assert.equal(completePixels, r.selectedMeans); assert.equal(fallbackPixels, r.fallbackPixels);
  }
  assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[flag], false);
});
