import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod, createFineReliefLodSamplingPacket, fineReliefLodSamplingBudget }
  from '../engine/terrain/fine-relief-render-lod.mjs';
import { createFineReliefLodRegion, planReliefLodRegion } from '../engine/terrain/relief-lod-cover.mjs';
import { createFineReliefLodGeographicSamplingWGSL } from '../shaders/webgpu/fine-relief-lod-sampling.mjs';

const sha = p => createHash('sha256').update(p).digest('hex');
const packetHash = p => sha(new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
export async function auditFineReliefLodSamplingBudget() {
  const loaded = await loadReliefLodSource(), { source, field, radius, x, y, provenance } = loaded;
  const before = packetHash(field.gpuPacket(radius));
  const recorded = JSON.parse(await readFile(new URL('../docs/evidence/fine-relief-lod-real-parent-sampling-20261104.json', import.meta.url), 'utf8'));
  for (const key of ['sourceHeightSha256', 'parentSha256', 'manifestSha256']) {
    if (recorded.source[key] !== provenance[key]) throw Error('Recorded GPU source does not match');
  }
  const shader = '@group(0) @binding(0) var<storage, read> globalRelief: array<f32>;\n'
    + createFineReliefLodGeographicSamplingWGSL() + `
@group(0) @binding(1) var<storage, read> queries: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> output: array<vec2f>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  if (id.x < arrayLength(&queries)) { output[id.x] = fineLodGeographicSample(queries[id.x]); }
}
`;
  if (recorded.shaderSha256 !== sha(shader)) throw Error('Recorded GPU shader does not match');
  const assets = [], levels = [], input = { latitudeErrorDeg: 0, longitudeErrorDeg: 0 };
  for (const levelIndex of [0, 1, 2, 5, 10]) {
    const cooked = await createReliefLodAsset(source, { levelIndex });
    const asset = await decodeReliefLodAsset(cooked.bytes, cooked); assets.push(asset);
    const render = await createFineReliefRenderLod(field, asset), budget = fineReliefLodSamplingBudget(render, input);
    const packet = createFineReliefLodSamplingPacket(render).words;
    const previous = recorded.results.find(r => r.fixture === `level-${levelIndex}.json`);
    if (previous && (previous.packetSha256 !== packetHash(packet) || !previous.result.ok
      || previous.result.mismatchCount !== 0 || previous.result.maxError > budget.heightErrorBudgetM)) {
      throw Error('Recorded GPU packet/result not covered');
    }
    levels.push({ budget, reusedGpuEvidence: previous ? { evidence: 'fine-relief-lod-real-parent-sampling-20261104.json',
      fixture: previous.fixture, packetSha256: previous.packetSha256, shaderSha256: recorded.shaderSha256,
      count: previous.result.count, maximumObservedErrorM: previous.result.maxError,
      newGpuExecution: false } : null });
  }
  const identity = { frameId: 'earth-sphere-body-fixed', sourceKey: `etopo60-blended/${x}/${y}` };
  const ideal = await createFineReliefLodRegion(field, assets, identity);
  const numeric = await createFineReliefLodRegion(field, assets, { ...identity, samplingError: input });
  const plans = [];
  for (const [east, south] of [[4, 4], [.25, 5]]) for (const altitudeM of [10000, 200000, 2000000, 20000000]) {
    const lat = 90 - y * 5 - south, lon = -180 + x * 5 + east;
    const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
    const radial = { x: Math.cos(a) * Math.sin(b), y: Math.sin(a), z: Math.cos(a) * Math.cos(b) };
    const camera = { ...identity, width: 1920, height: 1080, fovYDeg: 55, near: .1,
      position: Object.fromEntries(Object.entries(radial).map(([k, n]) => [k, n * (radius + altitudeM)])),
      forward: Object.fromEntries(Object.entries(radial).map(([k, n]) => [k, -n])),
      right: { x: Math.cos(b), y: 0, z: -Math.sin(b) },
      up: { x: -Math.sin(a) * Math.sin(b), y: Math.cos(a), z: -Math.sin(a) * Math.cos(b) } };
    const errorBudgetPx = .9;
    plans.push({ lat, lon, altitudeM, errorBudgetPx,
      ideal: planReliefLodRegion(ideal, { camera, errorBudgetPx }),
      numeric: planReliefLodRegion(numeric, { camera, errorBudgetPx }) });
  }
  const after = packetHash(field.gpuPacket(radius));
  if (before !== after) throw Error('Canonical packet changed');
  return { status: 'engineering-profile-not-GPU-certified-or-runtime-admitted', provenance,
    scope: 'normalized F32 input height sampling only, no direction/atan2/radial/root error included',
    canonicalPacketSha256Before: before, canonicalPacketSha256After: after,
    recordedGpuEvidenceReused: true, newGpuExecution: false, levels, plans };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await auditFineReliefLodSamplingBudget();
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
