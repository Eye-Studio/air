import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preparePointViewSource } from '../engine/terrain/point-view-qualification.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const [capture, output, referenceRoot] = process.argv.slice(2);
if (!capture || !output) throw Error('Expected captured AIRPRI01 gzip, output JSON and optional reference worktree');
const raw = gunzipSync(await readFile(capture), { maxOutputLength: 64 * 1024 * 1024 + 262156 });
if (raw.length < 12) throw Error('Capture truncated header');
if (raw.toString('ascii', 0, 8) !== 'AIRPRI01') throw Error('Capture magic');
const size = raw.readUInt32LE(8);
if (!(size > 0 && size <= 262144 && 12 + size < raw.length)) throw Error('Capture header');
const header = JSON.parse(raw.toString('utf8', 12, 12 + size));
if (!Array.isArray(header.sections) || header.sections.length !== 3
  || !Array.isArray(header.view?.uniforms) || header.view.uniforms.length !== 124) throw Error('Capture sections/uniforms');
let offset = 0, relief;
for (const section of header.sections) {
  if (section.offset !== offset || !Number.isSafeInteger(section.size) || section.size <= 0) throw Error('Capture extent');
  const bytes = raw.subarray(12 + size + offset, 12 + size + offset + section.size);
  if (bytes.length !== section.size || hash(bytes) !== section.sha256) throw Error('Capture checksum');
  if (section.name === 'relief') relief = new Float32Array(Uint8Array.from(bytes).buffer);
  offset += section.size;
}
if (12 + size + offset !== raw.length || !relief || relief[0] !== 3) throw Error('Capture v3 source');
const descriptor = relief[15], frame = relief.slice(descriptor + 4, descriptor + 36);
const samples = relief.slice(relief[descriptor + 2], relief[descriptor + 2] + frame[7] * frame[11]);
const base = header.view.uniforms;
const factories = [['candidate', preparePointViewSource]];
if (referenceRoot) factories.push(['reference', (await import(pathToFileURL(resolve(referenceRoot,
  'engine/terrain/point-view-qualification.mjs')))).preparePointViewSource]);
const owners = factories.map(([name, factory]) => ({ name, source: factory({ frame, samples, generation: hash(raw) }) }));
const summary = values => {
  const ordered = values.toSorted((a, b) => a - b);
  return { median: ordered[Math.floor(ordered.length / 2)], p95: ordered[Math.ceil(ordered.length * .95) - 1] };
};
const profiles = [];
try {
  for (const x of [0, 7500, 20000]) for (const pitch of [0, 30, 60, 90]) {
    const groups = new Map(owners.map(o => [o.name, []]));
    for (let round = 0; round < 21; round++) {
      const u = new Float32Array(base), angle = pitch * Math.PI / 180;
      u[4] = x + round * .05;
      u[59] = Math.hypot(...u.slice(4, 7).map((v, i) => v - u[56 + i])) - u[89];
      for (let k = 0; k < 3; k++) {
        u[72 + k] = base[72 + k] * Math.cos(angle) + base[80 + k] * Math.sin(angle);
        u[80 + k] = base[80 + k] * Math.cos(angle) - base[72 + k] * Math.sin(angle);
      }
      const hashes = [];
      for (const owner of round % 2 ? owners.toReversed() : owners) {
        const start = performance.now();
        const record = owner.source.prepareView({ frame, uniforms: u,
          plannerOptions: { maxLeaves: 16, coveragePhases: [0, 1, 2, 3, 4] } });
        const ms = performance.now() - start;
        try {
          const planHash = hash(JSON.stringify(record.plan)); hashes.push(planHash);
          groups.get(owner.name).push({ warmup: round < 5, ms, planHash,
            inspections: record.plan.inspections, qualifiedPixels: record.plan.qualifiedPixels });
        } finally { record.close(); }
      }
      if (new Set(hashes).size !== 1) throw Error('Changed continuous qualification plan');
    }
    for (const [name, values] of groups) profiles.push({ name, x, pitch,
      timing: summary(values.filter(v => !v.warmup).map(v => v.ms)), samples: values });
  }
  const report = { scope: 'Alternating Node CPU preparation; not browser/GPU/FPS acceptance',
    captureSha256: hash(raw), profiles, owners: owners.map(o => ({ name: o.name, status: o.source.status() })) };
  await writeFile(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, profiles: profiles.map(({ samples, ...p }) => p) }));
} finally { owners.forEach(o => o.source.close()); }
