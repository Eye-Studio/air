// Counter images intentionally replace color. Never a quality or cost candidate.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { assertAuditedSingleRayExpand } from './specular-relief-queue.mjs';
import { maskWgslComments } from './global-relief-stepper.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Counter anchor changed: ${before}`);
  return source.replace(before, after);
}

export function countedReliefExpand(source, range) {
  assertAuditedSingleRayExpand(source);
  const root = range(source, 'intersectGlobalReliefDistance');
  let code = once(root.text, '  let miss = -1.0;', '  reliefCounterClass = 1u;\n  let miss = -1.0;');
  code = once(code, '    return t;', '    reliefCounterClass = 2u;\n    return t;');
  code = once(code, 'for (var i = 0; i < stepLimit; i = i + 1) {',
    'for (var i = 0; i < stepLimit; i = i + 1) {\n    reliefCounterSteps += 1u;');
  code = once(code, '      retryConservative = true;',
    '      reliefCounterRetries += 1u;\n      retryConservative = true;');
  code = once(code, '      return tNext;', '      reliefCounterClass = 3u;\n      return tNext;');
  code = once(code, '      return tHit;', '      reliefCounterClass = 4u;\n      return tHit;');
  code = once(code, 'if (tNext >= tExit - 1.0e-12) { return miss; }',
    'if (tNext >= tExit - 1.0e-12) { reliefCounterClass = 5u; return miss; }');
  code = once(code, '  return miss;\n}', '  reliefCounterClass = 6u;\n  return miss;\n}');
  let out = source.slice(0, root.start) + code + source.slice(root.end);
  out = once(out, '  let bodyHit = intersectGravityBodyHit(ro, rd);',
    '  reliefCounterForeground = select(0u, 1u, hit.t > 0.0);\n  let bodyHit = intersectGravityBodyHit(ro, rd);');
  const entry = range(out, 'specularMain');
  let body = once(entry.text, '  let h2 = traceScene(base.reflOrigin, base.reflDir);',
    `  reliefCounterSteps = 0u; reliefCounterRetries = 0u; reliefCounterClass = 0u; reliefCounterForeground = 0u;
  let h2 = traceScene(base.reflOrigin, base.reflDir);
  specularStageRecords[recordIndex].atmosphereDist = f32(reliefCounterForeground);
  specularStageRecords[recordIndex].pad = f32(reliefCounterSteps
    | (reliefCounterRetries << 11u) | (reliefCounterClass << 21u));`);
  out = out.slice(0, entry.start) + body + out.slice(entry.end);
  return out + '\nvar<private> reliefCounterSteps: u32;\nvar<private> reliefCounterRetries: u32;\nvar<private> reliefCounterClass: u32;\nvar<private> reliefCounterForeground: u32;\n';
}

export function countedReliefCapture(bytes, range) {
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
  const expand = meta.manifest.stages[1], compose = meta.manifest.stages[4];
  if (meta.manifest.stages.slice(1).some(s => /\.\s*atmosphereDist\b/.test(maskWgslComments(s.code)))) {
    throw Error('Diagnostic field has an ordinary consumer');
  }
  expand.code = countedReliefExpand(expand.code, range);
  // Preserve every ordinary composition calculation; replace only publication.
  compose.code = once(compose.code,
    '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
    `  let diagnostic = u32(specularStageRecords[recordIndex].pad);
  textureStore(fxTemp, pixel, vec4f(f32(diagnostic & 2047u),
    f32((diagnostic >> 11u) & 1023u), f32(diagnostic >> 21u),
    1.0 + select(0.0, specularStageRecords[recordIndex].atmosphereDist, diagnostic != 0u)));`);
  meta.qaDiagnostic = { kind: 'dry-expand-relief-counts-v1',
    sourceSha256: createHash('sha256').update(bytes).digest('hex'),
    channels: ['steps', 'conservativeRetries', 'terminationClass', 'onePlusForegroundHit'],
    classes: ['notCalled', 'initialMiss', 'initialHit', 'toleranceHit', 'bracketHit', 'intervalExit', 'budgetExhausted'] };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, bytes.subarray(16 + size)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const loaded = await loadRayTransport('specular');
  writeFileSync(process.argv[3], countedReliefCapture(readFileSync(process.argv[2]), loaded.builder.functionRange), { flag: 'wx' });
}
