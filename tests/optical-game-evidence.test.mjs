// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hasRenderTickSourceRevision, restorePreRenderTickSource } from './helpers/render-tick-source-revision.mjs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { createOpticalPresentationWGSL } from '../shaders/webgpu/optical-presentation.mjs';
import { restoreDefaultOrbitalSceneWrapper, restoreDefaultOrbitalManifestWiring } from './helpers/box-source-revision.mjs';

const root = new URL('../docs/evidence/optical-scheduling-default-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function load(name) {
  const pin = index.artifacts[name]; assert.ok(pin, name);
  const url = new URL(pin.file, root); assert.ok(url.href.startsWith(new URL('../', root).href));
  const stored = await readFile(url); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
test('entry-v0 historical: controlled game GPU archive authenticates execution and reviewed default-source evolution without ordinary or performance acceptance', async () => {
  assert.equal(index.mode, 'optical-game');
  for (const name of Object.keys(index.artifacts)) await load(name);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    let current = (await readFile(new URL('../' + path, import.meta.url))).toString().replaceAll('\r\n', '\n');
    // Historical source authentication only; no whole-frame tick GPU claim.
    if (hasRenderTickSourceRevision(path)) current = restorePreRenderTickSource(path, current);
    // Reviewed default-only JS reversal; archive hashes and executed WGSL stay exact.
    if(path==='shaders/webgpu/ray-scene.js')current=restoreDefaultOrbitalSceneWrapper(current);
    if(path==='shaders/webgpu/ray-pass-manifest.js')current=restoreDefaultOrbitalManifestWiring(current);
    assert.equal(current, saved.toString().replaceAll('\r\n', '\n'), path);
  }
  assert.equal((await load('tool-source.mjs.txt')).toString().replaceAll('\r\n', '\n'),
    (await readFile(new URL('../tools/optical-game-gpu.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
  const report = JSON.parse(await load('report.json'));
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.width, 512); assert.equal(report.height, 320); assert.equal(report.frames, 64);
  assert.equal(report.retainedHdrInputs, false); assert.equal(report.afterDispose.graph.retainedBytes, 0);
  assert.equal(report.characterInputsAfter.bytes, 0);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(report[key], false);
  for (const [i, record] of report.records.entries()) {
    assert.equal(record.frame, i + 1); assert.equal(record.sequence.sampleIndex, i);
    assert.equal(record.controller.lastSubmittedGeneration, i + 1); assert.equal(record.controller.support.global, i === 0);
    assert.equal(record.inputs.lastSubmittedGeneration, i + 1);
    assert.equal(record.view.graph.temporal.lastSubmittedGeneration, i + 1);
  }
});
test('entry-v0 historical: executed primary, complete transport legs and output regenerate from the shared scoped factories', async () => {
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
    cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
  const graph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
  assert.equal((await load('transport-primary.wgsl')).toString(), graph.primary);
  assert.equal((await load('transport-center.wgsl')).toString(), graph.centerPrimary);
  for (const role of graph.roles) for (const [name, code] of Object.entries(role.graph.files))
    assert.equal((await load(`transport-${role.id}-${name}.wgsl`)).toString(), code);
  assert.equal((await load('output-presentation.wgsl')).toString(), createOpticalPresentationWGSL({ h, params }));
});
test('entry-v0 historical: GPU captures contain finite newly integrated HDR, stable central depth/motion, and no second post blur/history', async () => {
  let previousFocus;
  const colorHashes = [];
  for (const frame of [1, 16, 64]) {
    const scene = await load(`frame${frame}-scene.bin`), focus = await load(`frame${frame}-focus.bin`), hdr = await load(`frame${frame}-resolved.bin`);
    assert.equal(scene.length, 512 * 320 * 8); assert.equal(focus.length, scene.length); assert.equal(hdr.length, scene.length);
    for (const bytes of [scene, focus, hdr]) for (let i = 0; i < bytes.length / 2; i++) assert.ok(Number.isFinite(decodeHalf(bytes.readUInt16LE(i * 2))));
    for (let p = 0; p < 512 * 320; p++) {
      assert.equal(scene.readUInt16LE(p * 8 + 6), 0); assert.equal(focus.readUInt16LE(p * 8), 0);
      assert.equal(focus.readUInt16LE(p * 8 + 4), 0); assert.equal(focus.readUInt16LE(p * 8 + 6), 0);
    }
    if (previousFocus) assert.deepEqual(focus, previousFocus); previousFocus = focus;
    colorHashes.push(sha(hdr));
    const uniform = await load(`frame${frame}-uniform.bin`); assert.equal(uniform.readFloatLE(19 * 4), 3);
    assert.ok(uniform.readFloatLE(98 * 4) < 0); assert.ok(uniform.readFloatLE(99 * 4) > 0);
  }
  assert.equal(new Set(colorHashes).size, 3, 'Captured integration must evolve across sample counts');
});
