// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { cameraRay } from '../tools/dof-occlusion-reference.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { packApertureVisibilityFrame } from '../engine/render/aperture-visibility-frame.mjs';
import { restoreDefaultOrbitalManifestWiring } from './helpers/box-source-revision.mjs';

const root = new URL('../docs/evidence/aperture-visibility-20261107/', import.meta.url);
const read = name => readFile(new URL(name, root));
const report = JSON.parse(await read('gpu/report.json'));
const index = JSON.parse(await read('index.json'));
const sha = b => createHash('sha256').update(b).digest('hex');

test('entry-v0 historical: aperture visibility authenticates77 files and5 reconstructed source snapshots; not whole-frame requalification', async () => {
  assert.equal(index.files.length, 77); assert.equal(index.sources.length, 5);
  assert.equal(new Set(index.files.map(f => f.file)).size, 77);
  for (const pin of index.files) {
    assert.doesNotMatch(pin.file, /(?:^|\/)\.\.(?:\/|$)/);
    const bytes = await read(pin.file); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
  }
  for (const pin of index.sources) {
    let current = (await readFile(new URL('../' + pin.path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    if (pin.path === 'shaders/webgpu/ray-pass-manifest.js') {
      current = restoreDefaultOrbitalManifestWiring(current);
    }
    assert.equal(current, (await read(pin.file)).toString()); assert.equal(sha(current), pin.sha256);
  }
});

test('entry-v0 historical: GPU and native aperture sources equal shared manifest; five profiles passed Naga only', async () => {
  const { ray, manifest } = await loadRayTransport('glass');
  for (const id of ['trace', 'apertureVisibility'])
    assert.equal((await read(`gpu/${id}.wgsl`)).toString(), manifest.buildRayPassWGSL(ray, id, report.params));
  const catalog = JSON.parse(await read('native/manifest.json')), naga = JSON.parse(await read('native/naga.json'));
  assert.equal(catalog.runtimeActivated, false); assert.equal(catalog.radianceProduced, false);
  assert.equal(naga.records.length, 5); assert.equal(naga.gpuExecution, false); assert.equal(naga.shaderCompilation, false);
  for (const [i, profile] of catalog.records.entries()) {
    const code = (await read(`native/${profile.file}`)).toString();
    assert.equal(code, manifest.buildRayPassWGSL(ray, 'apertureVisibility', profile.params));
    assert.equal(naga.records[i].id, profile.id); assert.equal(naga.records[i].sourceSha256, sha(code));
    assert.equal(naga.records[i].exitCode, 0); assert.equal(naga.records[i].stderr, '');
    assert.match(naga.records[i].stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
  }
});

test('entry-v0 historical: actual four-plane readbacks match geometry, demand, partial tiles and eye isolation', async () => {
  const [w, h] = report.targetSize, [eye, , vw, vh] = report.inputRect;
  assert.deepEqual([w, h, eye, vw, vh], [20, 12, 3, 13, 9]);
  const config = { width: vw, height: vh, apertureDiameter: .5, focusDistance: 4, fovScale: Math.tan(Math.PI / 6) };
  const planes = new Map();
  for (const c of report.records) {
    const sample = await read(`gpu/${c.name}-sample.bin`);
    assert.deepEqual(sample, Buffer.from(packApertureVisibilityFrame({ lens: c.lens, enabled: c.enabled })));
    const mask = await read(`gpu/${c.name}-mask.bin`);
    const data = await Promise.all([0, 1, 2, 3].map(p => read(`gpu/${c.name}-hit${p}.bin`)));
    planes.set(c.name, data); let written = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const inside = x >= eye && x < eye + vw && y < vh;
      const selected = inside && (c.name === 'canonical' || c.enabled && c.name !== 'omitted'
        && c.name !== 'mask-size' && (mask.readUInt32LE((Math.floor(y / 8) * 2 + Math.floor((x - eye) / 8)) * 4) & 1));
      const pixel = y * w + x;
      if (!selected) {
        for (let p = 0; p < 4; p++) for (let a = 0; a < 4; a++)
          assert.equal(p === 0 ? data[p].readUInt32LE(pixel * 16 + a * 4) : data[p].readUInt16LE(pixel * 8 + a * 2),
            p === 0 ? 0x7fc0a111 : 0x7e11);
        continue;
      }
      written++;
      const ray = cameraRay(x - eye, y, c.lens, config); let id = -1, distance = Infinity, normal;
      for (const [i, sphere] of report.spheres.entries()) {
        const oc = ray.origin.map((v, a) => v - sphere.center[a]);
        const b = oc.reduce((s, v, a) => s + v * ray.direction[a], 0);
        const d = b * b - oc.reduce((s, v) => s + v * v, 0) + sphere.radius ** 2;
        if (d < 0) continue;
        const near = -b - Math.sqrt(d), t = near > 0 ? near : -b + Math.sqrt(d);
        if (t > 0 && t < distance) {
          id = i; distance = t;
          normal = ray.origin.map((v, a) => (v + t * ray.direction[a] - sphere.center[a]) / sphere.radius);
        }
      }
      const actual = data.map((b, p) => Array.from({ length: 4 }, (_, a) => p === 0
        ? b.readFloatLE(pixel * 16 + a * 4) : decodeHalf(b.readUInt16LE(pixel * 8 + a * 2))));
      assert.ok(actual.flat().every(Number.isFinite)); assert.equal(actual[2][3], id);
      assert.ok(Math.abs(actual[0][3] - (id < 0 ? -1 : distance)) < .001);
      if (id >= 0) {
        normal.forEach((v, a) => assert.ok(Math.abs(v - actual[0][a]) < .002));
        const sphere = report.spheres[id]; assert.deepEqual(actual[1], [...sphere.color, sphere.reflectivity]);
        assert.deepEqual(actual[2], [sphere.roughness, 0, 0, id]);
      } else { assert.deepEqual(actual[1], [0, 0, 0, 0]); assert.deepEqual(actual[2], [0, 0, 0, -1]); }
      assert.deepEqual(actual[3], [0, 0, 0, 0]);
    }
    assert.equal(written, c.written);
  }
  planes.get('central').forEach((p, i) => assert.deepEqual(p, planes.get('canonical')[i]));
  assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
});

test('entry-v0 historical: sample actually reveals material occluded by the pinhole foreground', async () => {
  const canonical = await read('gpu/canonical-hit2.bin'), revealed = {};
  for (const name of ['lens-left', 'lens-right']) {
    const optical = await read(`gpu/${name}-hit2.bin`); let count = 0;
    for (let y = 0; y < 9; y++) for (let x = 0; x < 13; x++) {
      const byte = ((y * 20 + x + 3) * 4 + 3) * 2;
      if (decodeHalf(canonical.readUInt16LE(byte)) === 0 && decodeHalf(optical.readUInt16LE(byte)) === 1) count++;
    }
    revealed[name] = count;
  }
  assert.deepEqual(revealed, report.revealedPixels); assert.deepEqual(revealed, { 'lens-left': 0, 'lens-right': 4 });
  for (const flag of ['shadedHdrAccepted', 'qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[flag], false);
});
