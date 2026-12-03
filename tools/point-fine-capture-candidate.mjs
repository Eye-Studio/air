// Explicit retained-frame experiment. Not imported by the game or asset build.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { reconstructCapturedFineRelief } from './captured-fine-relief.mjs';
import { appendPointFineTraceDomain } from '../engine/terrain/point-fine-trace-domain.mjs';
import { applyPointFineTraceDomain } from '../shaders/webgpu/point-fine-trace-domain.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const integer = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
function requireValue(ok, message) { if (!ok) throw Error(message); }

const LEGACY_UNIFORM_VEC4 = 31;
const CURRENT_UNIFORM_VEC4 = 33;
const BMNG_UNIFORM_SUFFIX = [
  'bmngTerrainBlend: vec4f',
  'bmngTerrainSecondaryBounds: vec4f',
];

export function acceptedCaptureUniformLayout(fields, uniforms, layouts) {
  if (!fields?.every(f => /^\w+:\s*vec4f$/.test(f))) return false;
  if (fields[22] !== 'characterParams: vec4f') return false;
  const layoutKey = layout => layout?.join(',');
  const legacyKey = layoutKey(fields);
  if (fields.length === LEGACY_UNIFORM_VEC4 && uniforms.size === LEGACY_UNIFORM_VEC4 * 16
      && layouts.every(layout => layoutKey(layout) === legacyKey)) {
    return true;
  }
  const prefix = fields.slice(0, LEGACY_UNIFORM_VEC4).join(',');
  if (fields.length !== CURRENT_UNIFORM_VEC4 || uniforms.size !== CURRENT_UNIFORM_VEC4 * 16) return false;
  if (fields.slice(LEGACY_UNIFORM_VEC4).join(',') !== BMNG_UNIFORM_SUFFIX.join(',')) return false;
  return layouts.every(layout => layout?.length === CURRENT_UNIFORM_VEC4
    && layoutKey(layout.slice(0, LEGACY_UNIFORM_VEC4)) === prefix
    && layoutKey(layout.slice(LEGACY_UNIFORM_VEC4)) === BMNG_UNIFORM_SUFFIX.join(','));
}

/** Preserve allocation/payload/layouts. Only current logical tail and source change. */
export function transformPointFineCapture(bytes, functionRange) {
  requireValue(Buffer.isBuffer(bytes) && bytes.length >= 16
    && bytes.subarray(0, 8).toString() === 'AIRSPC01', 'Capture framing');
  const jsonLength = bytes.readUInt32LE(8), payloadLength = bytes.readUInt32LE(12);
  requireValue(jsonLength <= 16 * 1024 * 1024 && bytes.length === 16 + jsonLength + payloadLength, 'Capture extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + jsonLength));
  requireValue(meta.schemaVersion === 1 && meta.kind === 'single-frame-specular-capture'
    && meta.transport?.plan?.recordStride === 384 && Array.isArray(meta.validationErrors)
    && meta.validationErrors.length === 0, 'Expected valid dry Specular capture');
  const stages = meta.manifest?.stages;
  requireValue(Array.isArray(stages) && stages.length === 5
    && new Set(stages.map(s => s.id)).size === 5
    && ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose']
      .every(id => stages.some(s => s.id === id && typeof s.code === 'string')), 'Specular stage identity');
  const payload = bytes.subarray(16 + jsonLength);
  requireValue(Array.isArray(meta.inputs) && Array.isArray(meta.output), 'Capture resources');
  const resources = [...meta.inputs, ...meta.output];
  requireValue(resources.every(r => r && typeof r.id === 'string')
    && new Set(resources.map(r => r.id)).size === resources.length, 'Unique captured resource IDs');
  function buffer(id) {
    const entries = meta.inputs.filter(r => r.id === id);
    requireValue(entries.length === 1, `Unique ${id}`);
    const r = entries[0], p = r.parts?.[0];
    requireValue(r.descriptor?.kind === 'buffer' && r.descriptor.offset === 0
      && r.parts.length === 1 && p && integer(p.offset, payloadLength)
      && integer(p.byteLength, payloadLength - p.offset)
      && p.byteLength === r.descriptor.size && p.byteLength % 4 === 0, `Buffer extent ${id}`);
    return { offset: p.offset, size: p.byteLength, bytes: payload.subarray(p.offset, p.offset + p.byteLength) };
  }
  const uniforms = buffer('group0:0'), relief = buffer('group0:18');
  // This capture ABI is all vec4f. Verify the source instead of trusting an index alone.
  const layouts = stages.map(stage => stage.code.match(/struct FrameUniforms\s*\{([\s\S]*?)\};/)?.[1]
    ?.replace(/\/\/[^\n]*/g, '').split(',').map(s => s.trim()).filter(Boolean));
  const fields = layouts[0];
  requireValue(acceptedCaptureUniformLayout(fields, uniforms, layouts)
    && stages.every(s => !s.code.includes('fn globalReliefTraceSample(')
      || /fn uGravityBodyRadius\(\) -> f32 \{ return u\.characterParams\.y; \}/.test(s.code)), 'Captured uniform ABI');
  const radius = uniforms.bytes.readFloatLE(22 * 16 + 4);
  requireValue(Number.isFinite(radius) && radius >= 100000, 'Captured radius');
  const word = i => relief.bytes.readFloatLE(i * 4);
  requireValue(relief.size >= 64 && word(0) === 3, 'Single point capture');
  const d = word(15), available = relief.size / 4;
  requireValue(integer(d, available - 40), 'Captured descriptor extent');
  const pw = word(d + 11), ph = word(d + 15);
  requireValue(integer(pw, 1025) && pw >= 3 && integer(ph, 1025) && ph >= 3, 'Point dimensions');
  const count = d + 40 + pw * ph;
  requireValue(count + 16 <= available, 'Captured allocation has no trailer capacity');
  const packet = new Float32Array(count);
  for (let i = 0; i < count; i++) packet[i] = word(i);
  const field = reconstructCapturedFineRelief(packet, { radius });
  const extended = appendPointFineTraceDomain(packet, field, { radius });
  const writes = [[relief.offset + (d + 37) * 4, 4], [relief.offset + count * 4, 64]];
  // Fail on aliasing, including another descriptor for this same allocation.
  for (const r of resources) for (const p of r.parts ?? []) {
    requireValue(integer(p.offset, payloadLength) && integer(p.byteLength, payloadLength - p.offset), 'Resource part extent');
    if (r.id === 'group0:18') continue;
    for (const [start, length] of writes) requireValue(p.offset + p.byteLength <= start
      || start + length <= p.offset, 'Candidate write aliases another captured resource');
  }
  const changedStages = [];
  for (const stage of stages) {
    if (!stage.code.includes('fn globalReliefTraceSample(')) continue;
    const before = stage.code;
    stage.code = applyPointFineTraceDomain(before, functionRange, { enabled: true });
    requireValue(stage.code !== before, 'Trace route not transformed');
    changedStages.push({ id: stage.id, before: sha(before), after: sha(stage.code) });
  }
  requireValue(changedStages.some(s => s.id === 'specularExpand')
    && changedStages.some(s => s.id === 'specularSolarLighting'), 'Actual body/solar callers required');
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  const output = Buffer.concat([header, json, payload]);
  const target = output.subarray(16 + json.length);
  target.writeFloatLE(extended[d + 37], writes[0][0]);
  for (let i = count; i < extended.length; i++) target.writeFloatLE(extended[i], relief.offset + i * 4);
  return { bytes: output, receipt: { status: 'RESEARCH_ONLY_NOT_ACTIVATED',
    originalCaptureSha256: sha(bytes), candidateCaptureSha256: sha(output),
    radius, logicalFloatCount: count, allocationBytes: relief.size,
    pointDimensions: [pw, ph], fineWindow: [packet[11], packet[12]],
    parentBound: packet[d + 3], coarseBound: extended[count + 2],
    changedStages, payloadWrites: writes, preserved: 'All other metadata and payload bytes',
    limits: 'Captured source build, not current browser FPS, shader bank publication or native terrain parity' } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const loaded = await loadRayTransport('specular');
  const result = transformPointFineCapture(readFileSync(process.argv[2]), loaded.builder.functionRange);
  writeFileSync(process.argv[3], result.bytes, { flag: 'wx' });
  console.log(JSON.stringify(result.receipt, null, 2));
}
