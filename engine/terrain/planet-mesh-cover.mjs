import { createPlanetMeshCoverPlan } from './planet-mesh-cover-plan.mjs';
import { createPlanetSurfaceCellMesh } from './planet-surface-mesh.mjs';

/** Synchronous CPU cooker for an async host/worker port, NOT a frame callback.
 * Covers the full cube-sphere and stitches 2:1 boundaries. This certifies
 * topology, not approximation error against the supplied composed source.
 * The caller must provide one immutable radial-source generation.
 */
export function createPlanetMeshCover({ generation, refine = [], maxLeaves = 128, maxLevel = 30,
  radius, relief, cells = 16, maxPayloadBytes = 64 * 1024 * 1024 } = {}) {
  if (!Number.isInteger(cells) || cells < 2 || cells > 128 || (cells & (cells - 1)) !== 0) {
    throw RangeError('Planet cover cells budget');
  }
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0) throw RangeError('Planet cover radius');
  if (!Number.isSafeInteger(maxPayloadBytes) || maxPayloadBytes < 1 || maxPayloadBytes > 512 * 1024 * 1024) {
    throw RangeError('Planet cover payload budget');
  }
  const crs = relief && Object.getOwnPropertyDescriptor(relief, 'verticalCrs');
  const sampler = relief && Object.getOwnPropertyDescriptor(relief, 'sampleHeight');
  if (!crs || crs.value !== 3855 || !sampler || typeof sampler.value !== 'function') {
    throw TypeError('Planet cover radial source data properties required');
  }
  const sampleHeight = sampler.value;
  const stable = Object.freeze({ verticalCrs: 3855, sampleHeight(lat, lon) { return sampleHeight.call(relief, lat, lon); } });
  const plan = createPlanetMeshCoverPlan({ generation, refine, maxLeaves, maxLevel });
  let upperPayloadBytes = 0;
  for (const cell of plan.cells) {
    const stitched = Object.values(cell.edgeRefinement).some(Boolean);
    const vertices = (cells + 1) ** 2 + (stitched ? 8 * cells : 0);
    const indices = 6 * cells ** 2 + (stitched ? 48 * cells : 0);
    upperPayloadBytes += vertices * 44 + indices * 4;
  }
  if (upperPayloadBytes > maxPayloadBytes) throw RangeError('Planet cover payload budget exceeded');
  // The full plan is known and budgeted before any source sampling. A failed
  // child cook never returns a partial shell that could be published as ready.
  const meshes = plan.cells.map(cell => createPlanetSurfaceCellMesh({ cell, edgeRefinement: cell.edgeRefinement,
    radius, relief: stable, generation, cells, bodySplit: true }));
  const payloadBytes = meshes.reduce((sum, mesh) => sum + mesh.positions.byteLength + mesh.indices.byteLength + mesh.heights.byteLength
    + mesh.bodyHigh.byteLength + mesh.bodyLow.byteLength, 0);
  if (payloadBytes > upperPayloadBytes) throw Error('Planet cover internal payload bound');
  return Object.freeze({ generation, radius, plan, meshes: Object.freeze(meshes), payloadBytes, upperPayloadBytes });
}
