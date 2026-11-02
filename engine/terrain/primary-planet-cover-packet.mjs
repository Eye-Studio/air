import { isOwnedPrimaryPlanetCover } from './planet-screen-error-cover.mjs';
import { snapshotPlanetScreenViews } from './planet-screen-error.mjs';
import { createPlanetMeshCoverPlan } from './planet-mesh-cover-plan.mjs';

const FIELDS = ['positions', 'bodyHigh', 'bodyLow', 'indices'];
const restoredCovers = new WeakSet();
export const isRestoredPrimaryPlanetCover = cover => restoredCovers.has(cover);
const LIMIT = 64 * 1024 * 1024;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const generationOk = n => typeof n === 'string' && n.trim() && n.length <= 1024 && !/[\x00-\x1f]/.test(n);

/** Distinct PRIMARY-ONLY raster payload. No BLAS/data/frame ray-scene ABI. */
export function packPrimaryPlanetCover(cover) {
  if (!isOwnedPrimaryPlanetCover(cover)) throw TypeError('Owned primary cover required for transfer');
  if (cover.meshes.length < 6 || cover.meshes.length > 512) throw RangeError('Primary cover transfer chunk budget');
  const lengths = Object.fromEntries(FIELDS.map(field => [field, cover.meshes.reduce((n, m) => n + m[field].length, 0)]));
  if (Object.values(lengths).reduce((n, v) => n + v * 4, 0) > LIMIT) throw RangeError('Primary cover transfer payload budget');
  const streams = Object.fromEntries(FIELDS.map(field => [field, new (field === 'indices' ? Uint32Array : Float32Array)(lengths[field])]));
  let positionOffset = 0, indexOffset = 0;
  const meshes = cover.meshes.map((m, i) => {
    for (const field of FIELDS) streams[field].set(m[field], field === 'indices' ? indexOffset : positionOffset);
    const result = { anchor: { ...m.anchor }, positionOffset, positionCount: m.positions.length, indexOffset, indexCount: m.indices.length,
      positionErrorMeters: cover.screenError.assessments[i].positionErrorMeters };
    positionOffset += m.positions.length; indexOffset += m.indices.length; return result;
  });
  const packet = { schema: 1, kind: 'air-primary-planet-cover', generation: cover.generation, radius: cover.radius,
    views: cover.screenError.views, cells: cover.screenError.cells, pixelError: cover.screenError.pixelError,
    maximumPixelError: cover.screenError.maximumPixelError, plan: cover.plan, meshes, streams,
    gpuAdmitted: false, visibilityCertified: false, normalsCertified: false };
  // Validate the producer boundary too, before any transferred buffer detaches.
  restorePrimaryPlanetCover(packet); return packet;
}

export function restorePrimaryPlanetCover(packet, expected = {}) {
  if (packet?.schema !== 1 || packet.kind !== 'air-primary-planet-cover' || !generationOk(packet.generation)
    || !finite(packet.radius) || packet.radius < 100000 || !Number.isInteger(packet.cells) || packet.cells < 2 || packet.cells > 128 || (packet.cells & (packet.cells - 1))
    || !finite(packet.pixelError) || packet.pixelError <= 0 || packet.pixelError > 32
    || !finite(packet.maximumPixelError) || packet.maximumPixelError < 0 || packet.maximumPixelError > packet.pixelError
    || packet.gpuAdmitted !== false || packet.visibilityCertified !== false || packet.normalsCertified !== false
    || !Array.isArray(packet.meshes) || packet.meshes.length < 6 || packet.meshes.length > 512
    || !Array.isArray(packet.plan?.cells) || packet.plan.generation !== packet.generation || packet.plan.cells.length !== packet.meshes.length)
    throw TypeError('Primary cover transfer identity/budget');
  const views = snapshotPlanetScreenViews(packet.views);
  if (expected.generation !== undefined && packet.generation !== expected.generation
    || expected.radius !== undefined && packet.radius !== expected.radius
    || expected.views !== undefined && JSON.stringify(views) !== JSON.stringify(snapshotPlanetScreenViews(expected.views))
    || expected.cells !== undefined && packet.cells !== expected.cells
    || expected.pixelError !== undefined && packet.pixelError !== expected.pixelError
    || expected.maxLeaves !== undefined && packet.meshes.length > expected.maxLeaves) throw Error('Primary cover transfer demand mismatch');
  const plan = createPlanetMeshCoverPlan({ generation: packet.generation, refine: packet.plan.cells.map(c => ({ face: c?.face, level: c?.level, x: c?.x, y: c?.y })), maxLeaves: 512 });
  if (JSON.stringify(plan) !== JSON.stringify(packet.plan)) throw Error('Primary cover transfer topology mismatch');
  let payloadBytes = 0;
  for (const field of FIELDS) {
    const a = packet.streams?.[field];
    if (!(a instanceof (field === 'indices' ? Uint32Array : Float32Array)) || !(a.buffer instanceof ArrayBuffer)
      || a.byteOffset !== 0 || a.byteLength !== a.buffer.byteLength || !a.length || !a.every(finite)) throw TypeError('Primary cover transfer owned streams');
    payloadBytes += a.byteLength;
  }
  if (payloadBytes > LIMIT || packet.streams.bodyHigh.length !== packet.streams.positions.length || packet.streams.bodyLow.length !== packet.streams.positions.length)
    throw RangeError('Primary cover transfer stream budget/shape');
  if (new Set(FIELDS.map(field => packet.streams[field].buffer)).size !== 4) throw TypeError('Primary cover transfer distinct streams');
  let positionOffset = 0, indexOffset = 0;
  const meshes = Array.from({ length: packet.meshes.length }, (_, i) => {
    const m = packet.meshes[i];
    if (!m || !['x', 'y', 'z'].every(k => finite(m.anchor?.[k])) || m.positionOffset !== positionOffset || m.indexOffset !== indexOffset
      || !Number.isInteger(m.positionCount) || m.positionCount < 9 || m.positionCount % 3 || m.positionCount > 3 * 257 * 257
      || !Number.isInteger(m.indexCount) || m.indexCount < 3 || m.indexCount % 3 || m.indexCount > 6 * 256 * 256
      || !finite(m.positionErrorMeters) || m.positionErrorMeters < 0
      || positionOffset + m.positionCount > packet.streams.positions.length || indexOffset + m.indexCount > packet.streams.indices.length)
      throw RangeError('Primary cover transfer chunk ranges');
    const e = plan.cells[i].edgeRefinement, sides = Object.values(e).filter(Boolean).length;
    const corners = Number(e.minU && e.minV) + Number(e.minU && e.maxV) + Number(e.maxU && e.minV) + Number(e.maxU && e.maxV);
    // Each refined edge adds `cells` midpoint vertices. Boundary fans add one
    // centre per touched microquad; adjacent marked edges share a corner fan.
    const vertices = (packet.cells + 1) ** 2 + 2 * sides * packet.cells - corners;
    const indices = 6 * packet.cells ** 2 + 9 * sides * packet.cells - 6 * corners;
    if (m.positionCount !== vertices * 3 || m.indexCount !== indices) throw RangeError('Primary cover transfer grid topology');
    const chunk = { generation: packet.generation, cell: plan.cells[i], anchor: Object.freeze({ ...m.anchor }) };
    for (const field of FIELDS) chunk[field] = packet.streams[field].subarray(field === 'indices' ? indexOffset : positionOffset,
      field === 'indices' ? indexOffset + m.indexCount : positionOffset + m.positionCount);
    if (chunk.indices.some(n => n >= m.positionCount / 3)) throw RangeError('Primary cover transfer index');
    positionOffset += m.positionCount; indexOffset += m.indexCount; return Object.freeze(chunk);
  });
  if (positionOffset !== packet.streams.positions.length || indexOffset !== packet.streams.indices.length) throw Error('Primary cover transfer trailing data');
  const restored = Object.freeze({ kind: packet.kind, generation: packet.generation, radius: packet.radius, cells: packet.cells, views,
    pixelError: packet.pixelError, maximumPixelError: packet.maximumPixelError, plan, meshes: Object.freeze(meshes), payloadBytes,
    screenError: Object.freeze({ views, cells: packet.cells, pixelError: packet.pixelError, maximumPixelError: packet.maximumPixelError,
      assessments: Object.freeze(packet.meshes.map(m => Object.freeze({ positionErrorMeters: m.positionErrorMeters }))) }),
    gpuAdmitted: false, visibilityCertified: false, normalsCertified: false,
    scope: 'Primary-view raster geometry only; not ray scene, GPU admission or shading-normal certificate' });
  restoredCovers.add(restored); return restored;
}
