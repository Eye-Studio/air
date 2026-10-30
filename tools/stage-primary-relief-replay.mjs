import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeTransportWorkload } from './candidates/transport-workload-binary.mjs';
import { buildPrimaryReliefReplay } from './candidates/primary-relief-replay.mjs';
import { applySolarParentERPSource, SOLAR_PARENT_ERP_CANDIDATE_REVISION } from './candidates/solar-parent-erp.mjs';

const [file, directory, ...extra] = process.argv.slice(2);
if (!file || !directory || extra.length) throw Error('Expected captured workload and existing served dist directory');
const stored = await readFile(resolve(file));
const bytes = file.endsWith('.gz') ? gunzipSync(stored, { maxOutputLength: 128 * 1024 * 1024 }) : stored;
const capture = await decodeTransportWorkload(bytes);
const reference = await buildPrimaryReliefReplay(capture);
const replay = await buildPrimaryReliefReplay(capture, { sourceTransform: applySolarParentERPSource });
const target = join(resolve(directory), 'tests');
await mkdir(target, { recursive: true });
const files = { shader: new TextEncoder().encode(replay.source), reference: new TextEncoder().encode(reference.source),
  rays: new Uint8Array(replay.rays.buffer), pixels: new Uint8Array(replay.pixelIds.buffer),
  uniforms: replay.uniforms, relief: replay.relief };
const assets = {};
for (const [name, data] of Object.entries(files)) {
  const sha256 = createHash('sha256').update(data).digest('hex');
  const path = `actual-relief-${name}.${sha256.slice(0, 12)}.bin`;
  await writeFile(join(target, path), data);
  assets[name] = { path, bytes: data.length, sha256 };
}
const manifest = { workloadSHA256: createHash('sha256').update(bytes).digest('hex'),
  sourceFrame: capture.metadata, assets, counts: replay.counts, scope: replay.scope,
  directionMode: 'primary-centre-grid', dispatchMapping: replay.dispatchMapping,
  candidate: 'solar-parent-erp', candidateRevision: SOLAR_PARENT_ERP_CANDIDATE_REVISION,
  entryPoint: replay.entryPoint, rayCount: replay.rays.length / 8 };
await writeFile(join(target, 'actual-relief-replay.json'), JSON.stringify(manifest, null, 2) + '\n');
await copyFile(new URL('../tests/actual-relief-replay-gpu.html', import.meta.url), join(target, 'actual-relief-replay-gpu.html'));
for (const name of ['actual-relief-result-summary.mjs', 'time-relief-query-pair.mjs']) {
  await copyFile(new URL('./candidates/' + name, import.meta.url), join(target, name));
}
console.log(JSON.stringify({ rayCount: manifest.rayCount, counts: manifest.counts,
  workloadSHA256: manifest.workloadSHA256, scope: manifest.scope }));
