// QA-only dry Expand scheduling experiment. No new GPU bindings or game policy.
import { createGlobalReliefStepper } from './global-relief-stepper.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createHash } from 'node:crypto';

// This experiment substitutes a scalar for one audited ray. Any dependency drift
// requires a fresh caller audit, not just matching text in an entrypoint.
const auditedSources = new Set([
  '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859', // retained217
  '3d1e4e514089cc2e0c5b99b4e19dc226df65ff8a4c4087a3ab35cefa034b0f7d', // full
  '64281e0ce67bc4f64b09e70349df1d21eb2aa6a493ae7c09f2647d64732284b3', // single
  'eda82bedf48ee09b832915e79e70affe7a26bb2dfa9ca8219d93573dc6b80c7e', // fused
]);

export function assertAuditedSingleRayExpand(source) {
  if (typeof source !== 'string' || !auditedSources.has(createHash('sha256').update(source).digest('hex'))) {
    throw Error('Audited single-ray Expand source required');
  }
}

export function queuedReliefExpand(source, range) {
  assertAuditedSingleRayExpand(source);
  const entry = range(source, 'specularMain');
  const root = range(source, 'intersectGlobalReliefDistance');
  const required = [
    'let pixel = glassTilePixel(gid);',
    'let recordIndex = glassTileRecordIndex(gid);',
    'let base = specularStageRecords[recordIndex].base;',
    'let h2 = traceScene(base.reflOrigin, base.reflDir);',
    'specularStageRecords[recordIndex].leaf = leaf;',
  ];
  if (!entry || !root || required.some(s => entry.text.split(s).length !== 2)
      || /traceWater|parent\.|rayIndex/.test(entry.text) || /\bqueueRelief\w*/.test(source)
      || !source.includes('array<SpecularCompactPixel>')
      || !source.includes('@compute @workgroup_size(8, 8)\nfn specularMain(')) {
    throw Error('Canonical compact dry Expand required');
  }
  const helpers = createGlobalReliefStepper(source, range).slice(source.length);
  const edits = [
    { ...root, text: root.text.slice(0, root.text.indexOf('{') + 1) + '\n return queueReliefCached;\n}' },
    { ...entry, text: entry.text.replace('fn specularMain(@builtin(global_invocation_id) gid: vec3u)',
      'fn queueReliefResume(gid: vec3u)') },
  ];
  let out = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  // Move the existing compute attribute from the now ordinary resume function.
  out = out.replace('@compute @workgroup_size(8, 8)\nfn queueReliefResume(', 'fn queueReliefResume(');
  return out + helpers + `
var<private> queueReliefCached: f32;
var<workgroup> queueReliefNext: atomic<u32>;
var<workgroup> queueReliefRoots: array<f32, 256>;

fn queueReliefGid(block: vec2u, job: u32) -> vec3u {
  return vec3u(block + vec2u(job % 16u, job / 16u), 0u);
}

fn queueReliefEligible(gid: vec3u) -> bool {
  if (gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y) { return false; }
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return false; }
  let index = glassTileRecordIndex(gid);
  if (index >= arrayLength(&specularStageRecords)) { return false; }
  return !(specularStageRecords[index].isSpecular < 0.5
    || specularStageRecords[index].base.applyReflection < 0.5);
}

@compute @workgroup_size(8, 8)
fn specularMain(@builtin(workgroup_id) wid: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  // Original ceil(extent/8) dispatch remains valid, but only even groups work.
  if (wid.x % 2u != 0u || wid.y % 2u != 0u || wid.z != 0u) { return; }
  let block = wid.xy * 8u;
  if (lane == 0u) { atomicStore(&queueReliefNext, 0u); }
  workgroupBarrier();
  var state: GlobalReliefStepperState;
  state.done = 1u;
  var job = 256u;
  loop {
    if (state.done != 0u) {
      if (job < 256u) { queueReliefRoots[job] = state.result; }
      job = atomicAdd(&queueReliefNext, 1u);
      if (job >= 256u) { break; }
      let gid = queueReliefGid(block, job);
      state.result = -1.0;
      if (!queueReliefEligible(gid) || !globalReliefEnabled()) { continue; }
      let index = glassTileRecordIndex(gid);
      let base = specularStageRecords[index].base;
      state = initGlobalReliefStepper(base.reflOrigin, base.reflDir, 0.01, 1.0e12);
    }
    advanceGlobalReliefStepper(&state);
  }
  workgroupBarrier();
  for (var slot = lane; slot < 256u; slot += 64u) {
    let gid = queueReliefGid(block, slot);
    if (gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y) { continue; }
    queueReliefCached = queueReliefRoots[slot];
    queueReliefResume(gid);
  }
}
`;
}

export function queuedReliefCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.subarray(0, 8).toString() !== 'AIRSPC01') throw Error('Capture framing');
  const size = bytes.readUInt32LE(8), payload = bytes.readUInt32LE(12);
  if (size > 16 * 1024 * 1024 || bytes.length !== 16 + size + payload) throw Error('Capture extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + size));
  const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
  if (meta.schemaVersion !== 1 || meta.kind !== 'single-frame-specular-capture'
      || meta.transport?.plan?.recordStride !== 384 || meta.transport.passGrouping !== 'grouped'
      || !Array.isArray(meta.manifest?.stages) || meta.manifest.stages.length !== 5
      || !meta.manifest.stages.every((s, i) => s.id === ids[i] && s.entryPoint === 'specularMain')
      || !Array.isArray(meta.validationErrors) || meta.validationErrors.length) throw Error('Canonical dry capture required');
  meta.manifest.stages[1].code = queuedReliefExpand(meta.manifest.stages[1].code, range);
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, bytes.subarray(16 + size)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const loaded = await loadRayTransport('specular');
  writeFileSync(process.argv[3], queuedReliefCapture(readFileSync(process.argv[2]), loaded.builder.functionRange), { flag: 'wx' });
}
