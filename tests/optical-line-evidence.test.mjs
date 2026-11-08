// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
async function archive(role) {
  const root = new URL(`../docs/evidence/optical-line-${role}-20261108/`, import.meta.url), index = JSON.parse(await readFile(new URL('index.json', root)));
  async function load(name) {
    const pin = index.artifacts[name]; assert.ok(pin, name); const url = new URL(pin.file, root);
    assert.ok(url.href.startsWith(new URL('../', root).href));
    const stored = await readFile(url); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
    const bytes = pin.compressed ? gunzipSync(stored) : stored; assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
  }
  return { root, index, load, report: JSON.parse(await load('report.json')) };
}

test('entry-v0 historical: line captures authenticate reconstructed pre-tick sources, authored lamps and effect policies; not whole-frame requalification', async () => {
  for (const role of ['direct', 'specular', 'glossy']) {
    const a = await archive(role), r = a.report;
    assert.equal(a.index.mode, 'optical-line'); assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
    assert.equal(r.role, role); assert.equal(r.triangleCount, 94800); assert.equal(r.params.lineLighting, true);
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(r[flag], false);
    for (const key of Object.keys(a.index.artifacts)) await a.load(key);
    for (const [path, pin] of Object.entries(a.index.sources)) {
      const saved = await readFile(new URL(pin.file, a.root)), current = await readFile(new URL('../' + path, import.meta.url));
      assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
      await assertRequalifiedOpticalSource(path, current, saved);
    }
    assert.deepEqual(await a.load('source-tools__optical-line-transport-gpu.mjs.txt'), await readFile(new URL('../tools/optical-line-transport-gpu.mjs', import.meta.url)));
    const u = await a.load('scene-uniform.bin'), lamps = await a.load('lamps.bin'), dark = await a.load('lamps-zero.bin');
    assert.equal(u.readFloatLE(90 * 4), 2); assert.equal(u.readFloatLE(17 * 4), role === 'glossy' ? 1 : 0);
    assert.equal(u.readFloatLE(15 * 4), 1); assert.equal(u.readFloatLE(35 * 4), 0); assert.equal(u.readFloatLE(43 * 4), 0);
    assert.equal(lamps.length, 96); assert.equal(dark.length, 96);
    for (let word = 0; word < 24; word++) {
      const value = lamps.readFloatLE(word * 4); assert.ok(Number.isFinite(value));
      assert.equal(dark.readFloatLE(word * 4), [7, 19].includes(word) ? 0 : value);
    }
    assert.ok(lamps.readFloatLE(3 * 4) > 0 && lamps.readFloatLE(15 * 4) > 0);
  }
});

test('entry-v0 historical: actual shared graph keeps every qualified line stage and bounded role/lane layout', async () => {
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  for (const role of ['direct', 'specular', 'glossy']) {
    const a = await archive(role), g = createApertureTransportGraph({ h, params: a.report.params, features: { reflections: true, glossy: true } });
    assert.equal((await a.load('primary.wgsl')).toString(), g.primary);
    const actual = g.roles.find(r => r.id === role).graph, manifest = JSON.parse(await a.load('actual-manifest.json'));
    assert.deepEqual(manifest, JSON.parse(JSON.stringify(actual.manifest))); assert.equal(manifest.bytesPerPixel, { direct: 16, specular: 384, glossy: 1120 }[role]);
    assert.equal(manifest.stages.length, 5);
    for (const [name, source] of Object.entries(actual.files)) assert.equal((await a.load(`actual-${name}.wgsl`)).toString(), source);
    if (role === 'glossy') assert.deepEqual(manifest.stageOrder.map(phase => manifest.dispatchWorkgroupsZ[phase]), [1, 1, 5, 6, 1]);
  }
});

test('entry-v0 historical: raw HDR independently proves CPU-camera parity, wrong-lens rejection and illumination of non-emitting receivers', async () => {
  for (const role of ['direct', 'specular', 'glossy']) {
    const a = await archive(role), [actual, reference, wrong, zero, material, darkMaterial, hit] = await Promise.all(
      ['actual-hdr.bin', 'reference-hdr.bin', 'wrong-pinhole-hdr.bin', 'lamps-zero-hdr.bin', 'primary-hit2.bin', 'lamps-zero-hit2.bin', 'primary-hit0.bin'].map(a.load));
    assert.equal(actual.length, 32 * 16 * 8); let maximum = 0, rejected = 0, contribution = 0, receiverContribution = 0, receivers = 0, characters = 0;
    for (let p = 0; p < 512; p++) {
      const receiver = hit.readFloatLE(p * 16 + 12) > 0 && decodeHalf(material.readUInt16LE(p * 8 + 2)) === 0 && decodeHalf(darkMaterial.readUInt16LE(p * 8 + 2)) === 0;
      receivers += receiver; characters += (Math.round(decodeHalf(material.readUInt16LE(p * 8 + 4))) & 2) !== 0;
      let fail = false;
      for (let c = 0; c < 4; c++) {
        const values = [actual, reference, wrong, zero].map(b => decodeHalf(b.readUInt16LE(p * 8 + c * 2))); assert.ok(values.every(Number.isFinite));
        if (c === 3) { assert.equal(values[0], values[1]); continue; }
        const [x, y, w, z] = values, tolerance = .004 + .004 * Math.abs(y);
        maximum = Math.max(maximum, Math.abs(x - y)); assert.ok(Math.abs(x - y) <= tolerance);
        fail ||= Math.abs(w - y) > tolerance; contribution = Math.max(contribution, Math.abs(x - z));
        if (receiver) receiverContribution = Math.max(receiverContribution, Math.abs(x - z));
      }
      rejected += fail;
    }
    assert.equal(maximum, a.report.maximum); assert.equal(rejected, a.report.wrongPixels); assert.ok(rejected > 0);
    assert.equal(contribution, a.report.contribution); assert.ok(receivers > 100 && receiverContribution > .01); assert.ok(characters > 0);
  }
});
