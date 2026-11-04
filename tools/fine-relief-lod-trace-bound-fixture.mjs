import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadReliefLodSource } from './relief-lod-fixture.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod, fineReliefLodTraceBounds } from '../engine/terrain/fine-relief-render-lod.mjs';

const sha = p => createHash('sha256').update(new Uint8Array(p.buffer, p.byteOffset, p.byteLength)).digest('hex');
export async function auditFineReliefLodTraceBounds() {
  const loaded = await loadReliefLodSource(), { field, radius, source, provenance } = loaded;
  const before = sha(field.gpuPacket(radius));
  const west = loaded.x * 5 - 180, north = 90 - loaded.y * 5;
  const positions = [];
  for (let y = 0; y < 201; y++) for (let x = 0; x < 201; x++) {
    positions.push([north - (y + .371) * 10 / 201, west + (x + .239) * 10 / 201]);
  }
  for (const south of [-.01, 0, .00001, .1, .25, .49, .5, 5, 9.5, 9.51, 9.75, 9.9, 9.99999, 10, 10.01]) {
    for (const east of [-.01, 0, .00001, .1, .25, .49, .5, 5, 9.5, 9.51, 9.75, 9.9, 9.99999, 10, 10.01]) {
      positions.push([north - south, west + east]);
    }
  }
  for (const lat of [-89.9999, -89.9, -80, -60, -30, 0, 30, 60, 80, 89.9, 89.9999]) {
    for (let lon = -180; lon <= 180; lon += 15) positions.push([lat, lon]);
  }
  const levels = [], epsilon = 1e-6;
  for (const levelIndex of [0, 1, 5, 10]) {
    const cooked = await createReliefLodAsset(source, { levelIndex });
    const asset = await decodeReliefLodAsset(cooked.bytes, cooked);
    const render = await createFineReliefRenderLod(field, asset);
    const bounds = fineReliefLodTraceBounds(render);
    if (fineReliefLodTraceBounds(render) !== bounds) throw Error('Trace preparation cache identity');
    let maxSlope = 0, minimumHeight = Infinity, maximumHeight = -Infinity;
    for (const [lat, lon] of positions) {
      const height = render.sampleHeight(lat, lon);
      const dlat = (render.sampleHeight(lat + epsilon, lon) - render.sampleHeight(lat - epsilon, lon)) / (2 * epsilon);
      const dlon = (render.sampleHeight(lat, lon + epsilon) - render.sampleHeight(lat, lon - epsilon)) / (2 * epsilon);
      const slope = Math.hypot(dlat, dlon / Math.cos(lat * Math.PI / 180)) * (180 / Math.PI) / (radius + height);
      if (!Number.isFinite(slope) || slope > bounds.tangentSlopeUpperBound * (1 + 1e-7)
        || height < bounds.minimumHeightM || height > bounds.maximumHeightM) {
        throw Error(`Bound violation ${JSON.stringify({ levelIndex, lat, lon, height, slope, bounds })}`);
      }
      maxSlope = Math.max(maxSlope, slope);
      minimumHeight = Math.min(minimumHeight, height); maximumHeight = Math.max(maximumHeight, height);
    }
    levels.push({ bounds, queries: positions.length, sampledMinimumHeightM: minimumHeight,
      sampledMaximumHeightM: maximumHeight, sampledTangentSlopeMaximum: maxSlope,
      sampledFieldGradientMaximum: Math.hypot(1, maxSlope) });
  }
  const after = sha(field.gpuPacket(radius));
  if (before !== after) throw Error('Canonical packet changed');
  return { scope: 'CPU F64 radial-field bound preparation; no GPU error or root/RHI/FPS admission',
    reference: 'finite-difference tangent gradients; smooth/edge samples are evidence, not interval proof',
    provenance, canonicalPacketSha256Before: before, canonicalPacketSha256After: after,
    queryCountPerLevel: positions.length, totalSampleQueries: positions.length * levels.length,
    epsilonDegrees: epsilon, levels };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await auditFineReliefLodTraceBounds();
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
