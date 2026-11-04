import { writeFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod, fineReliefLodCellBounds } from '../engine/terrain/fine-relief-render-lod.mjs';
import { createFineReliefLodRegion, planReliefLodRegion } from '../engine/terrain/relief-lod-cover.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const packetHash = p => sha(new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
function f64Hash(values) {
  const bytes = Buffer.alloc(values.length * 8);
  values.forEach((n, i) => bytes.writeDoubleLE(n, i * 8));
  return sha(bytes);
}

export async function runFineReliefEnvelopeFixture({ out } = {}) {
  if (!out || !path.isAbsolute(out)) throw Error('Supply --out=<new absolute JSON file>');
  for (let current = path.dirname(path.resolve(out)); ; current = path.dirname(current)) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Linked output parent');
    if (current === path.dirname(current)) break;
  }
  const { source, field, radius, x, y, provenance } = await loadReliefLodSource();
  const before = packetHash(field.gpuPacket(radius)), assets = [], report = {
    schema: 'air-fine-relief-lod-envelope-fixture-v1', status: 'CPU-parent-aware-cover-not-runtime-admitted',
    provenance, canonicalPacketBefore: before, levels: [], plans: [], limits: [
      'One spherical parent/fine window; no point/dual-window composition',
      'Engineering F64 bounds, no shared GPU geographic blend/normal/root proof',
      'Preparation and planning wall clocks are not game or GPU frame timings',
      'No RHI upload, physics, shadows, reflections or public default changed'],
  };
  const eastAt = u => (u * (source.width - 1) - .5) / 60;
  const southAt = v => (v * (source.height - 1) - .5) / 60;
  for (const levelIndex of [0, 1, 2, 5, 10]) {
    const cooked = await createReliefLodAsset(source, { levelIndex });
    const asset = await decodeReliefLodAsset(cooked.bytes, cooked); assets.push(asset);
    if (!levelIndex) continue;
    const render = await createFineReliefRenderLod(field, asset), started = performance.now();
    const certificate = fineReliefLodCellBounds(render), preparationMs = performance.now() - started;
    const heights = certificate.cellHeightBoundsM, errors = certificate.cellErrorBoundsM, weights = certificate.cellWeightBounds;
    const nx = asset.width - 1, ny = asset.height - 1;
    let samples = 0, maximumDifferenceM = 0, maximumErrorBoundM = 0, parentOutsideRawRange = 0;
    const raw = asset.cellHeightBoundsM, auditStart = performance.now();
    for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
      const at = cy * nx + cx;
      for (const fy of [0, .37, 1]) for (const fx of [0, .61, 1]) {
        const lat = 90 - y * 5 - southAt((cy + fy) / ny), lon = -180 + x * 5 + eastAt((cx + fx) / nx);
        const canonical = field.sampleHeight(lat, lon), result = render.sampleHeightWithBound(lat, lon);
        const difference = Math.abs(canonical - result.height);
        if (canonical < heights[2 * at] || canonical > heights[2 * at + 1]
          || result.height < heights[2 * at] || result.height > heights[2 * at + 1]
          || difference > errors[at] || result.weight < weights[2 * at] || result.weight > weights[2 * at + 1]) {
          throw Error(`Blended cell envelope failed at L${levelIndex}/${cx}/${cy}/${fx}/${fy}`);
        }
        if (canonical < raw[2 * at] || canonical > raw[2 * at + 1]) parentOutsideRawRange++;
        maximumDifferenceM = Math.max(maximumDifferenceM, difference); maximumErrorBoundM = Math.max(maximumErrorBoundM, errors[at]);
        samples++;
      }
    }
    report.levels.push({ levelIndex, width: asset.width, height: asset.height, cells: nx * ny, samples,
      parentOutsideRawRange, maximumDifferenceM, maximumErrorBoundM, preparationMs,
      auditMs: performance.now() - auditStart, parentQueries: certificate.parentQueries,
      globalFallbacks: certificate.globalFallbacks, coordinateGuardDeg: certificate.coordinateGuardDeg,
      artifactSha256: asset.artifactSha256, heightEnvelopeSha256: f64Hash(heights),
      errorEnvelopeSha256: f64Hash(errors), weightEnvelopeSha256: f64Hash(weights) });
  }
  const region = await createFineReliefLodRegion(field, assets, { frameId: 'earth-sphere-body-fixed', sourceKey: `etopo60-blended/${x}/${y}` });
  for (const [east, south] of [[4, 4], [.25, 5]]) for (const altitudeM of [10000, 200000, 2000000, 20000000]) {
    const lat = 90 - y * 5 - south, lon = -180 + x * 5 + east, a = lat * Math.PI / 180, b = lon * Math.PI / 180;
    const radial = { x: Math.cos(a) * Math.sin(b), y: Math.sin(a), z: Math.cos(a) * Math.cos(b) };
    const camera = { frameId: region.frameId, width: 1920, height: 1080, fovYDeg: 55, near: .1,
      position: Object.fromEntries(Object.entries(radial).map(([k, n]) => [k, n * (radius + field.sampleHeight(lat, lon) + altitudeM)])),
      forward: Object.fromEntries(Object.entries(radial).map(([k, n]) => [k, -n])),
      right: { x: Math.cos(b), y: 0, z: -Math.sin(b) },
      up: { x: -Math.sin(a) * Math.sin(b), y: Math.cos(a), z: -Math.sin(a) * Math.cos(b) } };
    const started = performance.now(), plan = planReliefLodRegion(region, { camera });
    if (plan.geometryContext?.canonicalPacketSha256 !== before || plan.geometryModel !== region.model) throw Error('Plan geometry identity');
    report.plans.push({ lat, lon, altitudeM, planningMs: performance.now() - started, plan });
  }
  report.canonicalPacketAfter = packetHash(field.gpuPacket(radius));
  if (before !== report.canonicalPacketAfter) throw Error('Canonical packet changed');
  await writeFile(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const match = process.argv.slice(2).join(' ').match(/^--out=(.+)$/);
  if (!match) throw Error('Expected --out=<new absolute JSON file>');
  const report = await runFineReliefEnvelopeFixture({ out: match[1] });
  console.log(JSON.stringify({ status: report.status, levels: report.levels,
    plans: report.plans.map(p => ({ altitudeM: p.altitudeM, kind: p.plan.kind, level: p.plan.levelIndex,
      checks: p.plan.checkedBounds, planningMs: p.planningMs })) }, null, 2));
}
