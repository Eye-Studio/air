import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { createOpticalPresentationWGSL } from '../shaders/webgpu/optical-presentation.mjs';
import { withRayPrimaryGBuffer } from '../shaders/webgpu/ray-primary-gbuffer.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';
import { restoreDefaultOrbitalSceneWrapper, restoreDefaultOrbitalManifestWiring } from './helpers/box-source-revision.mjs';

const root = new URL('../docs/evidence/optical-presentation-ray-primary-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function load(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const url = new URL(pin.file, root); assert.ok(url.href.startsWith(new URL('../', root).href));
  const stored = await readFile(url); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
test('historical presentation receipts authenticate reviewed default-source evolution and unchanged canonical optics', async () => {
  assert.equal(index.mode, 'optical-presentation');
  for (const name of Object.keys(index.artifacts)) await load(name);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    let current=await readFile(new URL('../' + path, import.meta.url));
    // Only default JS routing evolves here; no new GPU claim for absence mode.
    if(path==='shaders/webgpu/ray-scene.js')current=restoreDefaultOrbitalSceneWrapper(current.toString());
    if(path==='shaders/webgpu/ray-pass-manifest.js')current=restoreDefaultOrbitalManifestWiring(current.toString());
    await assertRequalifiedOpticalSource(path, current, saved);
  }
  for (const [name, path] of [['tool-source.mjs.txt', 'tools/optical-presentation-gpu.mjs'],
    ['presentation-owner-source.mjs.txt', 'rhi/webgpu-optical-presentation.mjs'],
    ['presentation-shader-source.mjs.txt', 'shaders/webgpu/optical-presentation.mjs']])
    assert.deepEqual(await load(name), await readFile(new URL('../' + path, import.meta.url)));
  const h = withRayPrimaryGBuffer(await loadRayTransport('glass')), params = { maxSpheres: 32, worldGeometry: false,
    primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
  assert.equal((await load('presentation.wgsl')).toString(), createOpticalPresentationWGSL({ h, params }));
  assert.equal((await load('canonical.wgsl')).toString(), h.manifest.buildRayPassWGSL(h.ray, 'outputResolved', params));
});

test('all GPU output pixels retain canonical RGB, separate motion and depth, without repeated blur/history', async () => {
  const r = JSON.parse(await load('report.json')); assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
  for (const key of ['qualityAccepted', 'ordinaryAccepted', 'performanceAccepted']) assert.equal(r[key], false);
  assert.equal(r.ownerModules, 1); assert.equal(r.ownerPipelines, 1); assert.equal(r.rejectedControls, 7);
  assert.equal(r.checkedFocusPixels, 512); assert.equal(r.exposure, 2); assert.equal(r.maxRgbError, 0);
  const scene = await load('actual-scene.bin'), focus = await load('actual-focus.bin'), reference = await load('actual-canonical.bin');
  const motion = await load('motion.bin'), hit = await load('input-primary-hit0.bin'), material = await load('material-poison.bin');
  assert.deepEqual(await load('actual-motion.bin'), motion);
  assert.deepEqual(await load('actual-radiance.bin'), await load('input-actual-hdr.bin'));
  let invalid = 0, moving = 0, maxDepthError = 0;
  for (let p = 0; p < 512; p++) {
    for (let c = 0; c < 3; c++) {
      assert.equal(scene.readUInt16LE(p * 8 + c * 2), reference.readUInt16LE(p * 8 + c * 2));
      assert.ok(Number.isFinite(decodeHalf(scene.readUInt16LE(p * 8 + c * 2))));
    }
    assert.equal(scene.readUInt16LE(p * 8 + 6), 0); assert.equal(focus.readUInt16LE(p * 8), 0);
    assert.ok(Number.isNaN(decodeHalf(material.readUInt16LE(p * 8))));
    const vector = Array.from({ length: 4 }, (_, c) => decodeHalf(motion.readUInt16LE(p * 8 + c * 2)));
    const valid = vector.every(Number.isFinite) && vector[2] > .5 && vector[3] <= .5;
    invalid += !valid; moving += valid && vector[0] !== 0;
    for (let c = 0; c < 2; c++) assert.equal(decodeHalf(focus.readUInt16LE(p * 8 + 4 + c * 2)), valid ? vector[c] : 0);
    const distance = hit.readFloatLE(p * 16 + 12), expected = Math.log2(Math.min(distance > 0 ? distance : 1e6, 1e12) + 1);
    const error = Math.abs(decodeHalf(focus.readUInt16LE(p * 8 + 2)) - expected);
    assert.ok(error <= Math.max(.001, Math.abs(expected) / 1024)); maxDepthError = Math.max(maxDepthError, error);
  }
  assert.equal(maxDepthError, r.maxDepthError); assert.ok(invalid > 0 && moving > 0);
  for (const [after, before] of [['scene', 'actual-canonical.bin'], ['borrowed-scene', 'actual-scene.bin'],
    ['borrowed-focus', 'actual-focus.bin'], ['borrowed-motion', 'motion.bin']])
    assert.deepEqual(await load(`after-dispose-${after}.bin`), await load(before));
});
