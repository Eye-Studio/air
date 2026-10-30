import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeTransportWorkload } from './candidates/transport-workload-binary.mjs';
import { buildActualReliefReplay } from './candidates/actual-relief-replay.mjs';
const [file, directory, ...args] = process.argv.slice(2);
if (!file || !directory || args.length % 2) throw Error('Expected workload.airray, served dist and optional trace/diagnostic-limit pairs');
const options = {};
for (let i = 0; i < args.length; i += 2) {
  if (args[i] === '--trace' && !Object.hasOwn(options, 'traceIndices') && /^\d+(,\d+){0,7}$/.test(args[i + 1])) options.traceIndices = args[i + 1].split(',').map(Number);
  else if (args[i] === '--diagnostic-limit' && !Object.hasOwn(options, 'diagnosticStepLimit') && /^\d+$/.test(args[i + 1])) options.diagnosticStepLimit = Number(args[i + 1]);
  else if (args[i] === '--candidate' && !Object.hasOwn(options, 'candidate') && ['parent-erp','blend-erp','solar-parent-erp'].includes(args[i + 1])) options.candidate = args[i + 1];
  else if (args[i] === '--direction-mode' && !Object.hasOwn(options, 'directionMode') && ['captured','sun-at-captured-origins'].includes(args[i + 1])) options.directionMode = args[i + 1];
  else throw Error('Unknown/duplicate diagnostic option');
}
const stored = await readFile(resolve(file));
const bytes = file.endsWith('.gz') ? gunzipSync(stored, { maxOutputLength: 128 * 1024 * 1024 }) : stored;
const capture = await decodeTransportWorkload(bytes);
if (options.candidate && (options.traceIndices || options.diagnosticStepLimit)) throw Error('Candidate comparison excludes step/budget instrumentation');
const reference = options.candidate ? await buildActualReliefReplay(capture, { directionMode: options.directionMode }) : null;
const candidates = {
  'parent-erp': ['./candidates/parent-erp-directional.mjs','applyParentERPDirectionalSource','PARENT_ERP_CANDIDATE_REVISION'],
  'blend-erp': ['./candidates/blend-erp-directional.mjs','applyBlendERPDirectionalSource','BLEND_ERP_CANDIDATE_REVISION'],
  'solar-parent-erp': ['./candidates/solar-parent-erp.mjs','applySolarParentERPSource','SOLAR_PARENT_ERP_CANDIDATE_REVISION'],
};
const candidate = candidates[options.candidate];
const candidateModule = candidate ? await import(candidate[0]) : null;
const transform = candidateModule?.[candidate[1]];
const replay = await buildActualReliefReplay(capture, { ...options, sourceTransform: transform });
const target = join(resolve(directory), 'tests'); await mkdir(target, { recursive: true });
const files = { shader: new TextEncoder().encode(replay.source),
  rays: new Uint8Array(replay.rays.buffer), pixels: new Uint8Array(replay.pixelIds.buffer), uniforms: replay.uniforms, relief: replay.relief };
if (reference) files.reference = new TextEncoder().encode(reference.source);
const assets = {};
for (const [name, data] of Object.entries(files)) {
  const sha256 = createHash('sha256').update(data).digest('hex');
  const path = `actual-relief-${name}.${sha256.slice(0, 12)}.bin`;
  await writeFile(join(target, path), data); assets[name] = { path, bytes: data.length, sha256 };
}
const manifest = { workloadSHA256: createHash('sha256').update(bytes).digest('hex'),
  sourceFrame: capture.metadata, assets, counts: replay.counts, scope: replay.scope, directionMode: replay.directionMode, dispatchMapping: replay.dispatchMapping,
  entryPoint: replay.entryPoint, rayCount: replay.rays.length / 8, ...(replay.trace ? { trace: replay.trace } : {}),
  ...(replay.diagnosticStepLimit ? { diagnosticStepLimit: replay.diagnosticStepLimit } : {}) };
if (reference) { manifest.candidate = options.candidate; manifest.candidateRevision = candidateModule[candidate[2]]; }
await writeFile(join(target, 'actual-relief-replay.json'), JSON.stringify(manifest, null, 2) + '\n');
await copyFile(new URL('../tests/actual-relief-replay-gpu.html', import.meta.url), join(target, 'actual-relief-replay-gpu.html'));
await copyFile(new URL('./candidates/actual-relief-result-summary.mjs', import.meta.url), join(target, 'actual-relief-result-summary.mjs'));
await copyFile(new URL('./candidates/time-relief-query-pair.mjs', import.meta.url), join(target, 'time-relief-query-pair.mjs'));
console.log(JSON.stringify({ rayCount: manifest.rayCount, counts: manifest.counts, workloadSHA256: manifest.workloadSHA256 }));
