// Explicit QA candidate: never shortens canonical maxT or shared Solar queries.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { assertAuditedSingleRayExpand } from './specular-relief-queue.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Nearest-hit anchor changed: ${before}`);
  return source.replace(before, after);
}

export function nearestReliefExpand(source, range) {
  assertAuditedSingleRayExpand(source);
  const root = range(source, 'intersectGlobalReliefDistance');
  let code = once(root.text, '  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);',
    `  if (tEnter >= reliefNearestLimit) { return miss; }
  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);`);
  // Loop rejection remains experimental until provider/range contracts are proved.
  code = once(code, 'for (var i = 0; i < stepLimit; i = i + 1) {',
    `for (var i = 0; i < stepLimit; i = i + 1) {
    if (t > reliefNearestLimit + max(0.1, abs(t) * 2.0e-6)) { return miss; }`);
  let out = source.slice(0, root.start) + code + source.slice(root.end);
  out = once(out, '  let bodyHit = intersectGravityBodyHit(ro, rd);',
    `  reliefNearestLimit = select(1.0e12, hit.t, hit.t > 0.0 && hit.t < 1.0e12);
  let bodyHit = intersectGravityBodyHit(ro, rd);`);
  return out + '\nvar<private> reliefNearestLimit: f32;\n';
}

export function nearestReliefCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.subarray(0, 8).toString() !== 'AIRSPC01') throw Error('Capture framing');
  const size = bytes.readUInt32LE(8), payload = bytes.readUInt32LE(12);
  if (size > 16 * 1024 * 1024 || bytes.length !== 16 + size + payload) throw Error('Capture extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + size));
  const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
  if (meta.qaDiagnostic || meta.schemaVersion !== 1 || meta.kind !== 'single-frame-specular-capture'
      || meta.transport?.plan?.recordStride !== 384 || meta.transport.passGrouping !== 'grouped'
      || !Array.isArray(meta.manifest?.stages) || meta.manifest.stages.length !== 5
      || !meta.manifest.stages.every((s, i) => s.id === ids[i] && s.entryPoint === 'specularMain')
      || !Array.isArray(meta.validationErrors) || meta.validationErrors.length) throw Error('Canonical dry capture required');
  meta.manifest.stages[1].code = nearestReliefExpand(meta.manifest.stages[1].code, range);
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, bytes.subarray(16 + size)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const loaded = await loadRayTransport('specular');
  writeFileSync(process.argv[3], nearestReliefCapture(readFileSync(process.argv[2]), loaded.builder.functionRange), { flag: 'wx' });
}
