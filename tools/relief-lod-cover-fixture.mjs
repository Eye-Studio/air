import { readFile, writeFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { sampleReliefLod } from '../engine/terrain/relief-lod-pyramid.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createReliefLodRegion, planReliefLodRegion } from '../engine/terrain/relief-lod-cover.mjs';
import { sphericalReliefBounds, classifyReliefPatch, projectReliefLodError } from '../engine/terrain/relief-lod-projection.mjs';

export async function runReliefLodCoverFixture({ out } = {}) {
  if (!out || !path.isAbsolute(out)) throw Error('Supply --out=<new absolute JSON file>');
  for (let current = path.dirname(path.resolve(out)); ; current = path.dirname(current)) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Linked output parent');
    if (current === path.dirname(current)) break;
  }
  const { source, radius, provenance, x, y } = await loadReliefLodSource();
  const pointReport = JSON.parse(await readFile(new URL('../docs/evidence/relief-lod-spherical-patch-alps-20261104.json', import.meta.url)));
  if (pointReport.identity.generation !== provenance.sourceHeightSha256) throw Error('Comparison source differs');
  const assets = [];
  for (let levelIndex = 0; ; levelIndex++) {
    const produced = await createReliefLodAsset(source, { levelIndex });
    if (produced.sourceGeneration !== provenance.sourceHeightSha256) throw Error('Cooked source mismatch');
    const decoded = await decodeReliefLodAsset(produced.bytes, produced);
    assets.push(decoded);
    if (decoded.width === 2 && decoded.height === 2) break;
  }
  const identity = { frameId: 'earth-sphere-body-fixed', sourceKey: `etopo60-raw-window/${x}/${y}`,
    sourceGeneration: provenance.sourceHeightSha256 };
  const west = -180 + x * 5 - .5 / 60, north = 90 - y * 5 + .5 / 60;
  const longitudeSpan = (source.width - 1) / 60, latitudeSpan = (source.height - 1) / 60;
  const region = createReliefLodRegion({ ...identity, assets, radius, west, north,
    longitudeSpan, south: north - latitudeSpan });
  const report = { schema: 'air-relief-lod-cover-fixture-v2', status: 'raw-region-proposals-not-runtime-admitted',
    provenance, geography: { radius, west, north, south: north - latitudeSpan, longitudeSpan },
    errorBudgetPx: 1, maxChecks: 4096, levels: region.levels,
    limits: ['Trusted raw-field geographic descriptor, not ALOD-encoded geo/CRS identity',
      'Whole raw region uniform LOD, not whole planet or blended runtime cover',
      'Primary symmetric frustum only; no horizon/occlusion/reflection/Solar residency eviction',
      'CPU preparation timing only; no game/GPU/FPS/native acceptance'], views: [] };
  for (const pointView of pointReport.views) {
    const { u, v, altitudeM } = pointView;
    const lat = north - latitudeSpan * v, lon = west + longitudeSpan * u;
    const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
    const radial = { x: Math.cos(a) * Math.sin(b), y: Math.sin(a), z: Math.cos(a) * Math.cos(b) };
    const sourceHeight = sampleReliefLod(source, u, v);
    const camera = { frameId: identity.frameId, width: 1920, height: 1080, fovYDeg: 55, near: .1,
      position: Object.fromEntries(Object.entries(radial).map(([axis, n]) => [axis, n * (radius + sourceHeight + altitudeM)])),
      forward: Object.fromEntries(Object.entries(radial).map(([axis, n]) => [axis, -n])),
      right: { x: Math.cos(b), y: 0, z: -Math.sin(b) },
      up: { x: -Math.sin(a) * Math.sin(b), y: Math.cos(a), z: -Math.sin(a) * Math.cos(b) } };
    const start = performance.now();
    const plan = planReliefLodRegion(region, { camera, errorBudgetPx: report.errorBudgetPx, maxChecks: report.maxChecks });
    report.views.push({ u, v, lat, lon, altitudeM, sourceHeight, pointOnlyLevel: pointView.proposedLevel,
      planningMs: performance.now() - start, plan });
    if (u === .4 && v === .4 && altitudeM === 2000000) {
      report.awayControl = planReliefLodRegion(region, { camera: { ...camera, forward: radial } });
      report.budgetControl = planReliefLodRegion(region, { camera, maxChecks: 1 });
      if (plan.kind !== 'selected') throw Error('Expected a selected source-backed level for exhaustive audit');
      const asset = assets.find(a => a.levelIndex === plan.levelIndex), ranges = asset.cellHeightBoundsM;
      const errors = asset.cellErrorBoundsM, nx = asset.width - 1, ny = asset.height - 1;
      const audit = { levelIndex: plan.levelIndex, checkedCells: 0, outsideCells: 0,
        unsafeCells: 0, maximumPixelBound: 0, scope: 'exhaustive same-source leaf oracle, no hierarchy shortcuts' };
      const started = performance.now();
      for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
        const at = cy * nx + cx;
        const bounds = sphericalReliefBounds({ frameId: identity.frameId, sourceKey: identity.sourceKey,
          generation: identity.sourceGeneration, radius, west: west + longitudeSpan * cx / nx,
          longitudeSpan: longitudeSpan * (cx + 1) / nx - longitudeSpan * cx / nx,
          north: north - latitudeSpan * cy / ny, south: north - latitudeSpan * (cy + 1) / ny,
          heightMin: ranges[2 * at], heightMax: ranges[2 * at + 1] });
        audit.checkedCells++;
        const visibility = classifyReliefPatch({ bounds, camera });
        if (visibility.kind === 'outside') { audit.outsideCells++; continue; }
        const projected = projectReliefLodError({ bounds, camera, boundsMethod: 'spherical-patch',
          error: { sourceKey: identity.sourceKey, generation: identity.sourceGeneration, metres: errors[at] } });
        if (visibility.kind === 'unknown' || projected.kind !== 'bounded' || projected.pixelErrorBound > report.errorBudgetPx) {
          audit.unsafeCells++;
        }
        audit.maximumPixelBound = Math.max(audit.maximumPixelBound, projected.pixelErrorBound);
      }
      audit.planningMs = performance.now() - started;
      if (audit.unsafeCells || audit.maximumPixelBound > plan.pixelErrorBound + 1e-8) throw Error('Hierarchy hid an unsafe source cell');
      report.exhaustiveSelectedAudit = audit;
    }
  }
  if (report.awayControl.kind !== 'culled' || report.awayControl.checkedBounds !== 0
    || report.budgetControl.kind !== 'canonical' || report.budgetControl.reason !== 'work-budget') {
    throw Error('Actual cover controls did not exercise expected gates');
  }
  await writeFile(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const match = process.argv.slice(2).join(' ').match(/^--out=(.+)$/);
  if (!match) throw Error('Expected --out=<new absolute JSON file>');
  const report = await runReliefLodCoverFixture({ out: match[1] });
  console.log(JSON.stringify({ status: report.status, views: report.views.map(({ lat, lon, altitudeM, pointOnlyLevel, planningMs, plan }) =>
    ({ lat, lon, altitudeM, pointOnlyLevel, planningMs, kind: plan.kind, levelIndex: plan.levelIndex,
      reason: plan.reason, checkedBounds: plan.checkedBounds })), awayControl: report.awayControl,
  budgetControl: report.budgetControl, exhaustiveSelectedAudit: report.exhaustiveSelectedAudit }, null, 2));
}
