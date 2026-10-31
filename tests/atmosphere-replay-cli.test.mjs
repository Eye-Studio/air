import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { encodeAtmosphereWorkload } from '../tools/candidates/atmosphere-workload.mjs';

async function controlledCapture() {
  const { manifest, ray } = await loadRayTransport('specular');
  const graph = manifest.buildSpecularTransportWGSL(ray,
    { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false });
  const offset = (type, name) => graph.manifest.layouts[type].members.find(m => m.name === name).offset;
  const directions = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [0, 0, 1]];
  const scratch = new Uint8Array(directions.length * 384), data = new DataView(scratch.buffer);
  const leaf = offset('SpecularCompactPixel', 'leaf');
  directions.forEach((rd, i) => {
    const start = i * 384;
    data.setFloat32(start + offset('SpecularCompactPixel', 'isSpecular'), 1, true);
    data.setFloat32(start + offset('SpecularCompactPixel', 'base') + offset('SpecularStageBase', 'applyReflection'), 1, true);
    data.setFloat32(start + leaf + offset('SpecularContinuationLeaf', 'hit') + offset('Hit', 't'), -1, true);
    rd.forEach((v, k) => data.setFloat32(start + leaf + offset('SpecularContinuationLeaf', 'rd') + k * 4, v, true));
  });
  const uniforms = new Float32Array(124);
  const vec = (index, values) => uniforms.set(values, index * 4);
  vec(1, [0, 1000, 0, 1]); vec(10, [0, 1, 0, 1]);
  vec(11, [0, 0, 1, 1]); vec(12, [1, 0, 0, 0]);
  vec(14, [0, -6371000, 0, 1000]); vec(22, [0, 6371000, 0, 0]);
  const sections = { scratch, tile: new Uint8Array(new Uint32Array([0, 0, 4, 1]).buffer),
    uniforms: new Uint8Array(uniforms.buffer), relief: new Uint8Array(64), terrain: new Uint8Array(128) };
  for (const [name, file] of Object.entries({ prepare: 'prepare', expand: 'expand', lighting: 'lighting', solar: 'solar-lighting' }))
    sections[name] = new TextEncoder().encode(graph.files[`specular-${file}.wgsl`]);
  return { metadata: { manifest: structuredClone(graph.manifest), captureSchema: 2,
    capturePoint: 'after-specularLighting', resourceScope: 'atmosphere-body', terrainVersion: 0,
    ownerSession: 1, frameSerial: 1, viewWidth: 4, viewHeight: 1, resizeGeneration: 0, tileIndex: 0,
    scope: 'CONTROLLED sphere/daylight, disabled terrain and relief. NOT a captured game frame.' }, sections };
}

async function removeFiles(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) await removeFiles(path); else await rm(path);
  }
  await rmdir(directory);
}

test('atmosphere capture CLI preserves complete input bytes and rejects invalid identity without publication', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'air-atmosphere-cli-'));
  try {
    const packet = await controlledCapture(), capture = join(directory, 'controlled.airatm'), out = join(directory, 'valid');
    await writeFile(capture, await encodeAtmosphereWorkload(packet));
    const run = spawnSync(process.execPath, ['tools/stage-atmosphere-replay.mjs', capture, out], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(run.error); assert.equal(run.status, 0, run.stdout + run.stderr);
    const receipt = JSON.parse(await readFile(join(out, 'receipt.json'), 'utf8'));
    assert.equal(receipt.rays, 4); assert.equal(receipt.terrainStorageBytes, 128);
    for (const name of ['uniforms', 'terrain', 'relief']) assert.deepEqual(new Uint8Array(await readFile(join(out, name + '.bin'))), packet.sections[name]);
    packet.metadata.frameSerial = 0;
    await writeFile(capture, await encodeAtmosphereWorkload(packet));
    const rejected = spawnSync(process.execPath, ['tools/stage-atmosphere-replay.mjs', capture, join(directory, 'rejected')], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(rejected.status, 1); assert.match(rejected.stderr, /Submitted capture frame identity/);
    assert.ok(!(await readdir(directory)).includes('rejected'));
    if (process.env.AIR_GPU_BUFFER_FIXTURE) {
      const reportPath = join(directory, 'gpu.json');
      const gpu = spawnSync(process.env.AIR_GPU_BUFFER_FIXTURE, [join(out, 'fixture.json'), reportPath],
        { encoding: 'utf8', windowsHide: true, timeout: 120000 });
      assert.ifError(gpu.error); assert.equal(gpu.status, 0, gpu.stdout + gpu.stderr);
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      assert.equal(report.status, 'PASS'); assert.deepEqual(report.errors, []); assert.equal(report.completionRecords, 4);
      const floats = new Float32Array(new Uint32Array(report.words).buffer);
      assert.equal(floats.length, 32); assert.ok([...floats].every(Number.isFinite));
      for (let i = 0; i < 4; i++) {
        assert.ok(floats[i * 8] > 0 && floats[i * 8 + 1] > 0 && floats[i * 8 + 2] > 0);
        assert.ok(floats[i * 8 + 3] > 0 && floats[i * 8 + 3] <= 1);
        assert.equal(floats[i * 8 + 7], 1234);
      }
      assert.ok(floats[4] < 0); assert.ok(Math.abs(floats[12] - 1002) < 2);
      assert.ok(floats[11] < floats[3]);
      console.log(JSON.stringify({ scope: packet.metadata.scope, adapter: report.adapter, compileMillis: report.compileMillis,
        completionRecords: report.completionRecords, values: [...floats] }));
    }
  } finally { await removeFiles(directory); }
});
