import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hasRenderTickSourceRevision, restorePreRenderTickSource } from './helpers/render-tick-source-revision.mjs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { summarizeOpticalPassTimestamps } from '../tools/helpers/optical-pass-profiler.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { restoreDefaultOrbitalSceneWrapper, restoreDefaultOrbitalManifestWiring } from './helpers/box-source-revision.mjs';

const root = new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url);
const index = JSON.parse(await readFile(new URL('index.json', root)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function load(name, prior = false) {
  const pin = (prior ? index.priorArtifacts : index.artifacts)[name]; assert.ok(pin, name);
  const url = new URL(pin.file, root); assert.ok(url.href.startsWith(new URL('../', root).href));
  const stored = await readFile(url); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = pin.compressed ? gunzipSync(stored) : stored;
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}

test('historical moving authored Lab authenticates execution, default-source evolution and exact uninstrumented pixel parity', async () => {
  for (const name of Object.keys(index.artifacts)) await load(name);
  for (const name of Object.keys(index.priorArtifacts)) await load(name, true);
  for (const [path, pin] of Object.entries(index.sources)) {
    const saved = await readFile(new URL(pin.file, root)); assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
    let current=(await readFile(new URL('../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    // Historical source authentication only; no whole-frame tick GPU claim.
    if(hasRenderTickSourceRevision(path))current=restorePreRenderTickSource(path,current);
    // Compare historical default bytes, not a new orbital-absence execution.
    if(path==='shaders/webgpu/ray-scene.js')current=restoreDefaultOrbitalSceneWrapper(current);
    if(path==='shaders/webgpu/ray-pass-manifest.js')current=restoreDefaultOrbitalManifestWiring(current);
    assert.equal(current, saved.toString().replaceAll('\r\n', '\n'), path);
  }
  const report = JSON.parse(await load('report.json')), prior = JSON.parse(await load('report.json', true));
  assert.equal(report.scenario, 'lab-profile'); assert.equal(prior.scenario, 'lab-motion');
  for (const r of [report, prior]) {
    assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []); assert.equal(r.frames, 64);
    assert.equal(r.width, 512); assert.equal(r.height, 320);
    assert.equal(r.afterDispose.graph.retainedBytes, 0); assert.equal(r.characterInputsAfter.bytes, 0);
    for (const flag of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(r[flag], false);
    const artifacts = r === report ? index.artifacts : index.priorArtifacts;
    for (const [name, pin] of Object.entries(r.pins)) {
      assert.equal(artifacts[name]?.bytes, pin.bytes, name);
      assert.equal(artifacts[name]?.sha256, pin.sha256, name);
    }
  }
  const names = Object.keys(index.artifacts).filter(name => /^frame\d+-(scene|focus|resolved|uniform|bvh)\.bin$|^frame\d+\.png$/.test(name));
  assert.equal(names.length, 30);
  for (const name of names) assert.deepEqual(await load(name), await load(name, true), name);
  assert.notDeepEqual(await load('tool-source.mjs.txt'), await load('tool-source.mjs.txt', true), 'historical control retains its actual pre-instrumentation tool');
  assert.equal((await load('tool-source.mjs.txt')).toString().replaceAll('\r\n', '\n'),
    (await readFile(new URL('../tools/optical-game-gpu.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
  const authored = JSON.parse(await load('authored-lab.json'));
  assert.equal(authored.geometry.boxes.length, 8); assert.equal(authored.geometry.spheres.length, 31); assert.equal(authored.line_lights.length, 2);
  const asset = JSON.parse(await load('lab-source-asset.json'));
  const source = await readFile(new URL('../' + asset.path, import.meta.url));
  assert.equal(source.length, asset.bytes); assert.equal(sha(source), asset.sha256);
});

test('real full-mesh positions agree bit-for-bit with every captured refit under root and pose changes', async () => {
  const report = JSON.parse(await load('report.json')), indices = await load('input-indices.bin');
  const poses = [await load('lab-pose0-positions.bin'), await load('lab-pose1-positions.bin')];
  assert.notDeepEqual(poses[0], poses[1]);
  const f32 = new Float32Array(1), word = new Uint32Array(f32.buffer);
  for (const frame of [1, 16, 32, 48, 64]) {
    const record = report.records[frame - 1], positions = poses[record.poseId], model = record.model;
    const uniform = await load(`frame${frame}-uniform.bin`), bvh = await load(`frame${frame}-bvh.bin`);
    const nodes = -uniform.readFloatLE(98 * 4), triangleOffset = uniform.readFloatLE(99 * 4);
    assert.equal(triangleOffset, nodes * 8); assert.equal(indices.length / 12, 94800);
    assert.equal(bvh.length / 4, triangleOffset + 94800 * 16);
    for (let t = 0; t < 94800; t++) for (let v = 0; v < 3; v++) {
      const i = indices.readUInt32LE((t * 3 + v) * 4), p = [0, 1, 2].map(c => positions.readFloatLE((i * 3 + c) * 4));
      for (let c = 0; c < 3; c++) {
        f32[0] = model[12 + c] + model[c] * p[0] + model[4 + c] * p[1] + model[8 + c] * p[2];
        assert.equal(bvh.readUInt32LE((triangleOffset + t * 16 + v * 3 + c) * 4), word[0]);
      }
    }
    const focus = await load(`frame${frame}-focus.bin`);
    let moving = 0;
    for (let p = 0; p < 512 * 320; p++) {
      assert.equal(focus.readUInt16LE(p * 8), 0, 'no second post DOF');
      const x = decodeHalf(focus.readUInt16LE(p * 8 + 4)), y = decodeHalf(focus.readUInt16LE(p * 8 + 6));
      assert.ok(Number.isFinite(x) && Number.isFinite(y)); if (Math.hypot(x, y) > .001) moving++;
    }
    if ([32, 48].includes(frame)) assert.ok(moving > 0, 'actual root/camera correspondence must move');
    if (frame === 64) assert.equal(moving, 0, 'final stationary hold must have no residual velocity');
  }
  assert.ok(report.records.slice(16, 32).every(r => r.controller.support.dynamicCasters === 1));
  assert.ok(report.records.slice(1).every(r => r.controller.support.global === false));
});

test('GPU timings and per-pass attribution derive from authenticated timestamp payloads, not host wall time', async () => {
  const report = JSON.parse(await load('report.json')), times = await load('gpu-timestamps.bin');
  assert.equal(times.length, 64 * 256); assert.equal(report.gpuTimesNs.length, 64);
  for (let f = 0; f < 64; f++) {
    const start = times.readBigUInt64LE(f * 256), end = times.readBigUInt64LE(f * 256 + 8);
    assert.ok(end > start && end - start < 120000000000n);
    assert.equal(Number(end - start), report.gpuTimesNs[f]);
  }
  const passes = JSON.parse(await load('frame32-pass-names.json'));
  assert.equal(passes.length, 204);
  assert.deepEqual(report.beforeDispose.graph.transport.capacity, [128, 128]);
  assert.deepEqual(summarizeOpticalPassTimestamps(await load('frame32-pass-timestamps.bin'), passes), report.passProfile);
  assert.equal(report.profiledFrame, 32);
  assert.match(report.timingScope, /excludes queue.writeBuffer/);
});
