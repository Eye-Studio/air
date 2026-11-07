import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = new URL('../docs/evidence/dof-final-chain-20261107/', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const report = JSON.parse(read('report.json'));
const index = JSON.parse(read('packet-index.json'));
const packets = JSON.parse(gunzipSync(read('packets.json.gz'), { maxOutputLength: 32 * 1024 * 1024 }));
const packet = name => Buffer.from(packets[name], 'base64');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('complete correction/owner/optics receipt binds every original artifact and exact shared shaders', async () => {
  assert.equal(index.files.length, 178); assert.equal(Object.keys(packets).length, 162);
  for (const file of index.files) {
    const bytes = file.file.endsWith('.bin') ? packet(file.file) : read(file.file);
    assert.equal(bytes.length, file.bytes); assert.equal(hash(bytes), file.sha256);
  }
  const { ray, manifest } = await loadRayTransport('specular');
  const params = { maxSpheres: 32, worldGeometry: true, primaryWater: true, globalRelief: false, cloudTransport: false };
  const sources = { source: manifest.buildRayPassWGSL(ray, 'outputRadiance', params),
    final: manifest.buildRayPassWGSL(ray, 'outputResolved', params), prefilter: ray.createRayDofLayerPrefilterWGSL(),
    reduce: ray.createRayDofReduceWGSL(), gather: ray.createRayDofBinnedGatherWGSL(), composite: ray.createRayDofCompositeWGSL() };
  for (const [id, source] of Object.entries(sources)) {
    assert.equal(read(id + '.wgsl').toString(), source); assert.equal(hash(source), report.sourceSha256[id]);
  }
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.records.length, 30);
  for (const flag of ['visualQualityAccepted', 'ordinaryAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
});

test('actual final HDR equals blurred radiance without receiver reattenuation; water identity and source alpha remain', () => {
  const normal = (condition, mode) => report.records.find(r => r.condition === condition && r.mode === mode && r.variant === 'normal');
  const data = (record, id) => packet(record.artifacts.find(a => a.file.endsWith('-' + id + '.bin')).file);
  const input = packet('input-color.bin');
  for (const mode of [1, 2, 3]) {
    const above = data(normal('above', mode), 'final'), disabled = data(normal('disabled', mode), 'final');
    assert.deepEqual(above, disabled);
    const submerged = data(normal('underwater', mode), 'final'); assert.notDeepEqual(submerged, above);
    for (const condition of ['above', 'disabled', 'underwater']) {
      const record = normal(condition, mode), final = data(record, 'final'), blurred = data(record, 'owner'), source = data(record, 'source');
      const focus = data(record, 'focus');
      for (let p = 0; p < 128 * 80; p++) {
        const x = p % 128, tag = x < 32 ? 0 : x < 64 ? 18 : x < 96 ? 48 : 80;
        for (let c = 0; c < 3; c++) assert.equal(final.readUInt16LE(p * 8 + c * 2), blurred.readUInt16LE(p * 8 + c * 2));
        assert.equal(final.readUInt16LE(p * 8 + 6), tag & 66 ? 0 : 0x3c00);
        assert.equal(source.readUInt16LE(p * 8 + 6), input.readUInt16LE(p * 8 + 6));
        assert.equal(focus.readUInt16LE(p * 8), 0);
        assert.equal(focus.readUInt16LE(p * 8 + 4), 0); assert.equal(focus.readUInt16LE(p * 8 + 6), 0);
      }
    }
  }
});

test('batched full-chain hardware intervals are reproduced from retained GPU timestamp words', () => {
  const timing = report.batchTiming;
  assert.equal(timing.available, true); assert.equal(timing.framesPerMode, 10); assert.equal(timing.discardedWarmupFrames, 2);
  for (const result of timing.modes) {
    const raw = packet(result.packet.file), samples = [];
    for (let i = 0; i < 10; i++) {
      const begin = raw.readBigUInt64LE(i * 256), end = raw.readBigUInt64LE(i * 256 + 8);
      assert.ok(end >= begin);
      const ms = end > begin ? Number(end - begin) / 1e6 : null;
      assert.equal(result.rows[i].gpuMs, ms);
      if (i >= 2) samples.push(ms);
    }
    assert.ok(samples.every(v => v !== null)); samples.sort((a, b) => a - b);
    assert.equal(result.medianGpuMs, (samples[3] + samples[4]) / 2); assert.equal(result.p95GpuMs, samples[7]);
  }
  assert.equal(report.width, 128); assert.equal(report.height, 80);
});
