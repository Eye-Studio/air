import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeTransportWorkload } from './candidates/transport-workload-binary.mjs';
import { buildBlendERPEnclosureFixture } from './blend-erp-enclosure-fixture.mjs';
const [captureFile, traceFile, directory, ...extra] = process.argv.slice(2);
if (!captureFile || !traceFile || !directory || extra.length) throw Error('Expected capture, explicit branch trace and served dist');
const stored = await readFile(resolve(captureFile));
const bytes = captureFile.endsWith('.gz') ? gunzipSync(stored, { maxOutputLength: 128 * 1024 * 1024 }) : stored;
const traceBytes = await readFile(resolve(traceFile));
if (traceBytes.length > 8 * 1024 * 1024) throw Error('Trace JSON byte budget');
const trace = JSON.parse(traceBytes.toString('utf8'));
const sha256 = data => createHash('sha256').update(data).digest('hex');
if (trace.workloadSHA256 !== sha256(bytes)) throw Error('Trace belongs to another workload');
const fixture = await buildBlendERPEnclosureFixture(await decodeTransportWorkload(bytes), trace);
const target = join(resolve(directory), 'tests'); await mkdir(target, { recursive: true });
const files = { shader: new TextEncoder().encode(fixture.source), rays: new Uint8Array(fixture.casesFloat32.buffer),
  pixels: new Uint8Array(fixture.pixelIds.buffer), uniforms: fixture.uniforms, relief: fixture.relief };
const assets = {};
for (const [key, data] of Object.entries(files)) {
  const hash = sha256(data), path = `actual-relief-${key}.${hash.slice(0, 12)}.bin`;
  await writeFile(join(target, path), data); assets[key] = { path, bytes: data.length, sha256: hash };
}
const manifest = { probe: 'blend-enclosure', workloadSHA256: sha256(bytes), traceSHA256: sha256(traceBytes),
  assets, entryPoint: fixture.entryPoint, rayCount: fixture.casesFloat32.length / 8, counts: fixture.counts,
  scope: fixture.scope, dispatchMapping: { mode: 'recorded-blend-step-probe', workgroupSize: [32, 1, 1] } };
await writeFile(join(target, 'actual-relief-replay.json'), JSON.stringify(manifest, null, 2) + '\n');
await copyFile(new URL('../tests/actual-relief-replay-gpu.html', import.meta.url), join(target, 'actual-relief-replay-gpu.html'));
for (const name of ['actual-relief-result-summary', 'time-relief-query-pair'])
  await copyFile(new URL(`./candidates/${name}.mjs`, import.meta.url), join(target, name + '.mjs'));
console.log(JSON.stringify({ cases: manifest.rayCount, counts: manifest.counts, scope: manifest.scope }));
