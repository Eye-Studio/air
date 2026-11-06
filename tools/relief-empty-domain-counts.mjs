// Diagnostic publication only: these images are neither quality nor cost evidence.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { emptyDomainCapture } from './relief-empty-domain.mjs';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Empty-count anchor changed: ${before}`);
  return source.replace(before, after);
}
function editFunction(source, range, name, edit) {
  const fn = range(source, name);
  return source.slice(0, fn.start) + edit(fn.text) + source.slice(fn.end);
}
export function analyzeEmptyDomainCounts(bytes, width, height) {
  if (!Buffer.isBuffer(bytes) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || width * height > 16_777_216 || bytes.length !== width * height * 8) {
    throw Error('Bounded exact RGBA16F counter extent required');
  }
  const half = word => {
    const exponent = word >> 10 & 31, fraction = word & 1023;
    return (word & 32768 ? -1 : 1) * (exponent === 31 ? (fraction ? NaN : Infinity)
      : exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24);
  };
  const totals = [0, 0, 0, 0], maxima = [0, 0, 0, 0];
  let activePixels = 0;
  for (let offset = 0; offset < bytes.length; offset += 8) {
    const v = [0, 2, 4, 6].map(k => half(bytes.readUInt16LE(offset + k)));
    if (v.some(x => !Number.isInteger(x) || x < 0 || x > 1025)
      || v[1] > v[0] || v[2] + v[3] > v[1]) throw Error(`Invalid empty-domain pixel ${offset / 8}`);
    if (v.some(Boolean)) activePixels++;
    v.forEach((x, i) => { totals[i] += x; maxima[i] = Math.max(maxima[i], x); });
  }
  return { kind: 'dry-expand-empty-domain-counts-v1', width, height,
    channels: ['helperAdmissions', 'skipAttempts', 'enlargedAcceptedSkips', 'rejectedSkips'],
    totals, maxima, activePixels, acceptedSkips: totals[1] - totals[3],
    unchangedStepSkips: totals[1] - totals[2] - totals[3],
    sha256: createHash('sha256').update(bytes).digest('hex'),
    limits: 'Instrumented dry Expand only; no quality, timing or whole-frame performance acceptance.' };
}
export function emptyDomainCountsCapture(bytes, range) {
  const candidate = emptyDomainCapture(bytes, range);
  const size = candidate.readUInt32LE(8);
  const meta = JSON.parse(candidate.subarray(16, 16 + size));
  const expand = meta.manifest.stages[1], compose = meta.manifest.stages[4];
  for (const name of ['globalReliefPointLocalTrace', 'pointFusionLocalTrace']) {
    expand.code = editFunction(expand.code, range, name, fn => once(fn,
      'if (clearance > 0.0) { tag = -clearance; }',
      'if (clearance > 0.0) { tag = -clearance; emptyCounts.x += 1u; }'));
  }
  expand.code = editFunction(expand.code, range, 'intersectGlobalReliefDistance', fn => {
    let root = once(fn, '    let stepT = select(',
      '    if (emptyDomain) { emptyCounts.y += 1u; }\n    let stepT = select(');
    root = once(root, '    if (emptyDomain && !(fNext > max(0.05, abs(tNext) * 1.0e-6))) {',
      '    if (emptyDomain && !(fNext > max(0.05, abs(tNext) * 1.0e-6))) {\n      emptyCounts.w += 1u;');
    return once(root, '    // Equal-sign endpoint exclusion balls',
      `    if (emptyDomain && trace.z / rdLen > min(abs(f) / rate * factor, trace.z / rdLen)) {
      emptyCounts.z += 1u;
    }
    // Equal-sign endpoint exclusion balls`);
  });
  expand.code = editFunction(expand.code, range, 'specularMain', fn => once(fn,
    '  let h2 = traceScene(base.reflOrigin, base.reflDir);',
    `  emptyCounts = vec4u(0u);
  let h2 = traceScene(base.reflOrigin, base.reflDir);
  specularStageRecords[recordIndex].pad = f32(emptyCounts.x | (emptyCounts.y << 11u));
  specularStageRecords[recordIndex].atmosphereDist = f32(emptyCounts.z | (emptyCounts.w << 11u));`));
  expand.code += '\nvar<private> emptyCounts: vec4u;\n';
  compose.code = once(compose.code,
    '  textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
    `  let ab = u32(specularStageRecords[recordIndex].pad);
  let cd = select(0u, u32(specularStageRecords[recordIndex].atmosphereDist), ab != 0u);
  textureStore(fxTemp, pixel, vec4f(f32(ab & 2047u), f32(ab >> 11u), f32(cd & 2047u), f32(cd >> 11u)));`);
  meta.qaDiagnostic = {
    kind: 'dry-expand-empty-domain-counts-v1',
    sourceSha256: createHash('sha256').update(bytes).digest('hex'),
    channels: ['helperAdmissions', 'skipAttempts', 'enlargedAcceptedSkips', 'rejectedSkips'],
    // One canonical root call per Expand invocation; at most 1024 iterations.
    maxPerChannel: 1025,
  };
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(candidate.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, candidate.subarray(16 + size)]);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  writeFileSync(process.argv[3], emptyDomainCountsCapture(readFileSync(process.argv[2]), builder.functionRange), { flag: 'wx' });
}
