import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPointSeedWriterFixture } from './point-seed-writer-fixture.mjs';
import { preparePointViewSource } from '../engine/terrain/point-view-qualification.mjs';

const summarize = values => {
  const sorted = values.toSorted((a, b) => a - b);
  return { median: sorted[Math.floor(sorted.length / 2)],
    p95: sorted[Math.ceil(sorted.length * .95) - 1], max: sorted.at(-1) };
};
function camera(base, x, pitch) {
  const u = new Float32Array(base), a = pitch * Math.PI / 180;
  u[4] = x;
  u[59] = Math.hypot(...u.slice(4, 7).map((v, i) => v - u[56 + i])) - u[89];
  for (let k = 0; k < 3; k++) {
    u[72+k] = base[72+k]*Math.cos(a)+base[80+k]*Math.sin(a);
    u[80+k] = base[80+k]*Math.cos(a)-base[72+k]*Math.sin(a);
  }
  return u;
}

/** Bounded Node CPU profile, not a browser/GPU/FPS acceptance certificate. */
export async function measurePointViewPreparation() {
  const built = await buildPointSeedWriterFixture();
  const start = performance.now();
  const source = preparePointViewSource({ frame: built.frame, samples: built.samples, generation: built.packet.sha256 });
  const sourcePreparationMs = performance.now() - start, profiles = [];
  try {
    // Alternate policies within each pose to avoid comparing only cold and hot
    // JIT phases. Keep every sample; the first five rounds are explicit warmup.
    for (const x of [0, 7500, 20000]) for (const pitch of [0, 30, 60, 90]) {
      const groups = new Map([16, 64].map(maxLeaves => [maxLeaves, []]));
      for (let round = 0; round < 21; round++) for (const maxLeaves of (round % 2 ? [64, 16] : [16, 64])) {
        const u = camera(built.packet.metadata.view.uniforms, x + round * .05, pitch);
        const a = performance.now();
        const record = source.prepareView({ frame: built.frame, uniforms: u,
          plannerOptions: { maxLeaves, coveragePhases: [0, 1, 2, 3, 4] } });
        try {
          const b = performance.now();
          source.packPrepared(record, { generation: source.generation, frame: built.frame, uniforms: u });
          const c = performance.now();
          groups.get(maxLeaves).push({ warmup: round < 5, prepareMs: b - a, packMs: c - b,
            qualifiedPixels: record.plan.qualifiedPixels, inspections: record.plan.inspections });
        } finally { record.close(); }
      }
      for (const [maxLeaves, samples] of groups) {
        const retained = samples.filter(s => !s.warmup);
        profiles.push({ x, pitchFromNadirDegrees: pitch, maxLeaves, samples,
          prepareMs: summarize(retained.map(s => s.prepareMs)), packMs: summarize(retained.map(s => s.packMs)),
          maximumInspections: Math.max(...retained.map(s => s.inspections)),
          minimumQualifiedPixels: Math.min(...retained.map(s => s.qualifiedPixels)) });
      }
    }
    return { schema: 1, scope: 'Node CPU moving-view preparation only; not browser frame time, GPU cost or FPS',
      sourceSha256: built.packet.sha256, resolution: [built.fixture.width, built.fixture.height],
      sourcePreparationMs, sourceStatus: source.status(), profiles };
  } finally { source.close(); }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const report = await measurePointViewPreparation();
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, profiles: report.profiles.map(({ samples, ...profile }) => profile) }));
}
