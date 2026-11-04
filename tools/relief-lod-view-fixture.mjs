import { writeFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { buildReliefLodPyramid, sampleReliefLod } from '../engine/terrain/relief-lod-pyramid.mjs';
import { sphericalReliefBounds, projectReliefLodError } from '../engine/terrain/relief-lod-projection.mjs';

/** Actual source, but raw-fine mathematical proposal only; not the blended runtime surface. */
export async function runReliefLodViewFixture({ x = 37, y = 8, out } = {}) {
  if (!out || !path.isAbsolute(out)) throw Error('Supply --out=<new absolute JSON file>');
  for (let current = path.dirname(path.resolve(out)); ; current = path.dirname(current)) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Linked output parent');
    if (current === path.dirname(current)) break;
  }
  const { source, radius, provenance } = await loadReliefLodSource({ x, y });
  const levels = buildReliefLodPyramid(source);
  const identity = { frameId: 'earth-sphere-body-fixed', sourceKey: `etopo60-raw-window/${x}/${y}`,
    generation: provenance.sourceHeightSha256 };
  // Actual fine-relief packet lattice: gx=east*60+.5, gy=south*60+.5.
  const longitude = u => -180 + x * 5 + (u * (source.width - 1) - .5) / 60;
  const latitude = v => 90 - y * 5 - (v * (source.height - 1) - .5) / 60;
  const report = { format: 'air-relief-lod-view-proposals-v2', status: 'offline-not-runtime-admitted',
    identity, provenance, viewport: { width: 1920, height: 1080, fovYDeg: 55, near: .1 },
    errorBudgetPx: 1, limits: ['Raw fine field, not global/fine blend or ellipsoid',
      'ID match only; no serialized GPU sampler admission', 'Cell proposals, not a complete per-frame scene selection',
      'No f32, normal, root, seam, reflection or Solar certificate', 'No app, physics, native or FPS change'], views: [] };
  for (const [u, v] of [[.4, .4], [.67, .62], [.2, .78]]) {
    const lat = latitude(v), lon = longitude(u), rlat = lat * Math.PI / 180, rlon = lon * Math.PI / 180;
    const radial = { x: Math.cos(rlat) * Math.sin(rlon), y: Math.sin(rlat), z: Math.cos(rlat) * Math.cos(rlon) };
    const right = { x: Math.cos(rlon), y: 0, z: -Math.sin(rlon) };
    const up = { x: -Math.sin(rlat) * Math.sin(rlon), y: Math.cos(rlat), z: -Math.sin(rlat) * Math.cos(rlon) };
    const sourceHeight = sampleReliefLod(levels[0], u, v);
    for (const altitudeM of [100, 1000, 10000, 200000, 2000000, 20000000]) {
      const camera = { ...report.viewport, frameId: identity.frameId, right, up,
        forward: Object.fromEntries(Object.entries(radial).map(([key, n]) => [key, -n])),
        position: Object.fromEntries(Object.entries(radial).map(([key, n]) => [key, n * (radius + sourceHeight + altitudeM)])) };
      const candidates = levels.map((level, index) => {
        const nx = level.width - 1, ny = level.height - 1;
        const cx = Math.min(nx - 1, Math.floor(u * nx)), cy = Math.min(ny - 1, Math.floor(v * ny));
        const at = cy * nx + cx, heights = level.cellHeightBoundsM, error = level.cellErrorBoundsM[at];
        const bounds = sphericalReliefBounds({ ...identity, radius, west: longitude(cx / nx),
          longitudeSpan: longitude((cx + 1) / nx) - longitude(cx / nx),
          south: latitude((cy + 1) / ny), north: latitude(cy / ny),
          heightMin: heights[2 * at], heightMax: heights[2 * at + 1] });
        const input = { bounds, camera, error: { ...identity, metres: error } };
        const aabb = projectReliefLodError(input);
        const result = projectReliefLodError({ ...input, boundsMethod: 'spherical-patch' });
        return { level: index, cell: [cx, cy], heightRangeM: [heights[2 * at], heights[2 * at + 1]],
          heightErrorM: error, ...result,
          aabbComparison: { kind: aabb.kind, reason: aabb.reason, minDepthM: aabb.minDepthM,
            pixelErrorBound: Number.isFinite(aabb.pixelErrorBound) ? aabb.pixelErrorBound : null },
          pixelErrorBound: Number.isFinite(result.pixelErrorBound) ? result.pixelErrorBound : null };
      });
      const eligible = candidates.filter(c => c.kind === 'bounded' && c.pixelErrorBound <= report.errorBudgetPx);
      const aabbEligible = candidates.filter(c => c.aabbComparison.kind === 'bounded'
        && c.aabbComparison.pixelErrorBound <= report.errorBudgetPx);
      report.views.push({ u, v, lat, lon, sourceHeight, altitudeM,
        proposedLevel: eligible.at(-1)?.level ?? null, fallback: eligible.length ? null : 'canonical',
        aabbProposedLevel: aabbEligible.at(-1)?.level ?? null, candidates });
    }
  }
  await writeFile(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).map(arg => {
    const match = arg.match(/^--(x|y|out)=(.+)$/);
    if (!match) throw Error('Expected --x=<n> --y=<n> --out=<new absolute JSON file>');
    return [match[1], match[1] === 'out' ? match[2] : Number(match[2])];
  }));
  const report = await runReliefLodViewFixture(args);
  console.log(JSON.stringify({ status: report.status, generation: report.identity.generation,
    views: report.views.map(({ lat, lon, altitudeM, proposedLevel, aabbProposedLevel, fallback }) =>
      ({ lat, lon, altitudeM, proposedLevel, aabbProposedLevel, fallback })) }, null, 2));
}
