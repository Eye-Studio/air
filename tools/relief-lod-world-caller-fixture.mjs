import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod } from '../engine/terrain/fine-relief-render-lod.mjs';
import { prepareReliefLodWorldCaller } from '../engine/terrain/relief-lod-world-caller.mjs';

const out = process.argv[2];
if (!out || !path.isAbsolute(out)) throw Error('NEW absolute output JSON path required');
const scope = { window: { EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {}, packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
  EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) } }, Float32Array,
  GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } };
for (const file of ['rhi/webgpu-scene-buffers.js', 'engine/terrain/relief-world-frame.js']) {
  vm.runInNewContext(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), scope);
}
const sceneBuffers = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers({
  createBuffer: options => ({ ...options, destroy() {} }), queue: { writeBuffer() {} },
}, { maxSpheres: 1, globalRelief: true, reliefSourceCapture: true });
const { source, field, radius, provenance } = await loadReliefLodSource();
const packet = field.gpuPacket(radius); sceneBuffers.uploadGlobalRelief(packet);
const state = sceneBuffers.getGlobalReliefState(), combined = Object.freeze({ ...state, dataState: state, shaderRevision: 0 });
const owner = scope.window.EngineReliefWorldFrame.createOwner({ getSourceState: () => combined });
const xyz = a => ({ x: a[0], y: a[1], z: a[2] });
const dot = (a, b) => a.reduce((s, n, i) => s + n * b[i], 0);
const lat = 46.5 * Math.PI / 180, lon = 9.5 * Math.PI / 180;
const up = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
const east = [Math.cos(lon), 0, -Math.sin(lon)], north = [-Math.sin(lat) * Math.sin(lon), Math.cos(lat), -Math.sin(lat) * Math.cos(lon)];
const report = { scope: 'actual ETOPO selected-LOD CPU prefix vs existing canonical outer-shell exclusion; NOT GPU/FPS acceptance',
  provenance, globalMaximumHeightM: packet[5], cases: [], effectivePrefixes: 0, advancedPrefixes: 0 };
for (const levelIndex of [0, 1, 5, 10]) {
  const encoded = await createReliefLodAsset(source, { levelIndex });
  const asset = await decodeReliefLodAsset(encoded.bytes, encoded), render = await createFineReliefRenderLod(field, asset);
  for (const height of [10000, 50000, 200000]) {
    const cpu = { camera: xyz([0, 0, 0]), bodyCenter: xyz(up.map(n => -n * (radius + height))),
      cameraHeight: height, radius, renderOrigin: xyz([0, 0, 0]) };
    const packed = { ...cpu, bodyCenter: xyz(up.map(n => Math.fround(-n * (radius + height)))) };
    owner.beginFrame(); owner.publish(owner.prepare({ slot: 0, cpu, packed })); owner.submit();
    const record = owner.get(0);
    const caller = await prepareReliefLodWorldCaller({ render, owner, record, sceneBuffers,
      canonicalFallback: () => -1 }); // Capture prefix only; this callback is NOT an intersection oracle.
    for (const x of [-.3, 0, .3]) for (const y of [-.3, 0, .3]) {
      const raw = up.map((n, i) => -n + east[i] * x + north[i] * y), length = Math.hypot(...raw);
      const rd = raw.map(n => Math.fround(n / length));
      const a = dot(rd, rd), b = (radius + height) * dot(up, rd), h = height - packet[5], shellR = radius + packet[5];
      const c = h * (2 * shellR + h), disc = b * b - a * c;
      if (!(disc > 0)) throw Error('Fixture must cross the existing canonical outer shell');
      const q = -b - Math.sign(b) * Math.sqrt(disc), enter = Math.max(0, Math.min(q / a, c / q));
      const result = caller.trace({ origin: cpu.camera, direction: xyz(rd), originErrorM: 0, directionError: 0, parameterError: 0,
        minT: 0, maxT: height * 3, competingMaxT: height * 3 });
      const effective = result.resumeT > enter + .1;
      if (result.advances) report.advancedPrefixes++;
      if (effective) report.effectivePrefixes++;
      report.cases.push({ levelIndex, height, x, y, canonicalErrorM: render.maximumCanonicalErrorM,
        advances: result.advances, queries: result.queries, resumeT: result.resumeT, canonicalOuterShellEnterT: enter,
        effectiveBeyondExistingShell: effective, reason: result.reason });
    }
  }
}
report.gate = report.effectivePrefixes ? 'some-effective-prefixes-needs-root-image-cost-gates' : 'no-effective-prefix-beyond-existing-shell-do-not-benchmark-or-enable';
owner.close(); sceneBuffers.dispose();
await writeFile(out, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ out, cases: report.cases.length, advancedPrefixes: report.advancedPrefixes,
  effectivePrefixes: report.effectivePrefixes, gate: report.gate }));
