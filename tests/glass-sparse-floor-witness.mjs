/**
 * CPU sparse floor witness for the committed v3 geometric field.
 * Uses the same packed publication and trilinear reader as sparseLiquidSample,
 * not fixture counters or total node occupancy alone.
 */
import { decodeSparsePublication, sparseLatticeCoord } from '../engine/water/sparse-publication.mjs';
import { glassDomainFromPose } from '../engine/water/glass-pose-domain.mjs';
import { classifyGlassVolumeBox } from '../engine/water/glass-volume-domain.mjs';
import { createGlassVessel, toVesselLocal } from '../engine/water/vessel.mjs';
import { probeCommittedSparseFloorVertical } from './glass-sparse-floor-ray.mjs';

const f32 = Math.fround;

export const SPARSE_FLOOR_WITNESS_SCOPE =
  'Committed-field floor band scan plus optional bounded vertical sparse rays; not visible puddle proof or conserved volume';

export const FLOOR_WITNESS_DEFAULT_CONTROLS = Object.freeze({
  dry: Object.freeze([0.2, 0.12, 0.2]),
  empty: null,
});

/** Slice one committed GPU field + 16-byte status into validated views. */
export function decodeCommittedSparseField(fieldBytes, statusBytes) {
  if (!(fieldBytes instanceof ArrayBuffer) && !(fieldBytes instanceof SharedArrayBuffer)) {
    throw new TypeError('committed field must be an ArrayBuffer');
  }
  if (fieldBytes.byteLength < 128 || fieldBytes.byteLength % 4 !== 0) {
    throw new RangeError('committed field byte length');
  }
  const publication = new Uint32Array(fieldBytes);
  const status = statusBytes instanceof Uint32Array
    ? (statusBytes.length === 4 ? statusBytes : null)
    : (statusBytes instanceof ArrayBuffer && statusBytes.byteLength === 16
      ? new Uint32Array(statusBytes) : null);
  if (!status) throw new TypeError('committed status must be Uint32Array(4) or 16-byte buffer');
  decodeSparsePublication(publication, status);
  return Object.freeze({ publication, status: Uint32Array.from(status) });
}

function trilinearSample(pub, point) {
  const { tiles, floats, tileCount, tileCells, pitch, nodeBase, nodesPerTile } = pub;
  const n = tileCells + 1;
  for (let t = 0; t < tileCount; t++) {
    const axes = [0, 1, 2].map(k => Array.from({ length: n }, (_, i) => sparseLatticeCoord(pitch, tiles[32 + t * 4 + k], tileCells, i)));
    if (axes.some((a, k) => point[k] < a[0] || point[k] > a[tileCells])) continue;
    const cell = axes.map((a, k) => {
      for (let i = 0; i < tileCells; i++) if (point[k] <= a[i + 1]) return i;
      return tileCells - 1;
    });
    const u = axes.map((a, k) => (point[k] - a[cell[k]]) / (a[cell[k] + 1] - a[cell[k]]));
    let value = 0;
    for (let i = 0; i < 8; i++) {
      const p = cell.map((v, k) => v + ((i >> k) & 1));
      let weight = 1;
      for (let k = 0; k < 3; k++) weight *= ((i >> k) & 1) ? u[k] : 1 - u[k];
      value += weight * floats[nodeBase + (t * nodesPerTile + (p[2] * n + p[1]) * n + p[0]) * 4];
    }
    return { inDomain: true, value: f32(value) };
  }
  return { inDomain: false, value: f32(-pub.floats[5]) };
}

function vesselFromPublication(pub, glassDimensions) {
  const [innerRadius, outerRadius, height, bottomThickness] = glassDimensions.map(f32);
  return createGlassVessel({
    innerRadius, outerRadius: outerRadius ?? innerRadius + 0.003, height, bottomThickness,
    position: { x: pub.floats[16], y: pub.floats[17], z: pub.floats[18] },
    orientation: { x: pub.floats[20], y: pub.floats[21], z: pub.floats[22], w: pub.floats[23] },
  });
}

function insideVesselCavity(vessel, point) {
  const local = toVesselLocal(vessel, { x: point[0], y: point[1], z: point[2] });
  const r = Math.hypot(local.x, local.z);
  return r < vessel.innerRadius && local.y >= vessel.bottomThickness && local.y <= vessel.height;
}

function controlSample(pub, point, iso) {
  const p = point.map(f32);
  const sample = trilinearSample(pub, p);
  const occupied = sample.inDomain && sample.value > iso;
  return Object.freeze({
    point: Object.freeze(p),
    inDomain: sample.inDomain,
    phi: sample.value,
    occupied,
    pass: !occupied,
  });
}

/**
 * Scan floor-adjacent trilinear cells wholly outside glass for iso-positive scalars.
 */
export function scanSparseFloorAdjacentOccupied(publication, status, options = {}) {
  const {
    floorY,
    glassDimensions,
    isoLevel = 0,
    floorBandM = null,
    maxLocations = 32,
    dryControl = FLOOR_WITNESS_DEFAULT_CONTROLS.dry,
    emptyControl = FLOOR_WITNESS_DEFAULT_CONTROLS.empty,
  } = options;
  const floor = f32(floorY);
  const iso = f32(isoLevel);
  if (!Number.isFinite(floor) || f32(floor) !== floor) throw new RangeError('canonical floorY');
  if (f32(iso) !== iso) throw new RangeError('canonical isoLevel');
  if (!Array.isArray(glassDimensions) || glassDimensions.length !== 4) {
    throw new TypeError('glassDimensions required');
  }
  const pub = decodeSparsePublication(
    publication instanceof Uint32Array ? publication : new Uint32Array(publication),
    status instanceof Uint32Array ? status : new Uint32Array(status),
    iso,
  );
  const glass = glassDomainFromPose(
    pub.floats.subarray(16, 19),
    pub.floats.subarray(20, 24),
    glassDimensions.map(f32),
  );
  const vessel = vesselFromPublication(pub, glassDimensions);
  const bandM = f32(floorBandM ?? pub.pitch);
  if (!(bandM > 0)) throw new RangeError('floor band must be positive');
  const { tiles, floats, tileCount, tileCells, pitch, nodeBase, nodesPerTile } = pub;
  const n = tileCells + 1;
  const locations = [];
  let maxPhi = iso;
  let positiveCells = 0;
  for (let t = 0; t < tileCount; t++) {
    const tb = 32 + t * 4;
    const tx = tiles[tb], ty = tiles[tb + 1], tz = tiles[tb + 2];
    const offset = t * nodesPerTile;
    const coord = (tile, local) => sparseLatticeCoord(pitch, tile, tileCells, local);
    const xs = Array.from({ length: n }, (_, i) => coord(tx, i));
    const ys = Array.from({ length: n }, (_, i) => coord(ty, i));
    const zs = Array.from({ length: n }, (_, i) => coord(tz, i));
    const phi = (lx, ly, lz) => floats[nodeBase + (offset + (lz * n + ly) * n + lx) * 4];
    for (let z = 0; z < tileCells; z++) for (let y = 0; y < tileCells; y++) for (let x = 0; x < tileCells; x++) {
      const lo = [xs[x], ys[y], zs[z]], hi = [xs[x + 1], ys[y + 1], zs[z + 1]];
      if (hi[1] < floor || lo[1] > floor + bandM) continue;
      if (classifyGlassVolumeBox(glass, lo, hi) === 2) continue;
      const center = lo.map((v, k) => f32((v + hi[k]) * 0.5));
      if (insideVesselCavity(vessel, center)) continue;
      const corners = Array.from({ length: 8 }, (_, i) => phi(x + (i & 1), y + ((i >> 1) & 1), z + ((i >> 2) & 1)));
      const peak = Math.max(...corners.map(f32));
      if (peak <= iso) continue;
      positiveCells++;
      maxPhi = Math.max(maxPhi, peak);
      if (locations.length < maxLocations) {
        locations.push(Object.freeze({
          center: Object.freeze(center),
          bounds: Object.freeze({ lo: Object.freeze(lo.map(f32)), hi: Object.freeze(hi.map(f32)) }),
          peakPhi: peak,
          tile: Object.freeze([tx, ty, tz]),
        }));
      }
    }
  }
  const emptyPoint = emptyControl ?? [0.11, floor, 0.11];
  const controls = Object.freeze({
    dry: controlSample(pub, dryControl, iso),
    empty: controlSample(pub, emptyPoint, iso),
  });
  const controlsPass = controls.dry.pass;
  const liquidPuddleIndicated = controlsPass && positiveCells > 0 && maxPhi > iso && locations.length > 0;
  return Object.freeze({
    threshold: Object.freeze({ iso, floorY: floor, bandM, pitch: pub.pitch, support: pub.floats[5] }),
    footprint: Object.freeze({
      pitch: pub.pitch,
      cellThicknessM: pub.pitch,
      bandM,
      tileCells,
    }),
    controls,
    outsideVesselFloorAdjacent: Object.freeze({
      positiveCells,
      maxPhi,
      locations: Object.freeze(locations),
    }),
    liquidPuddleIndicated,
    puddleClaim: false,
    verticalRayProbe: 'not-run',
    scope: SPARSE_FLOOR_WITNESS_SCOPE,
  });
}

/** Read committed GPU field/status, CPU floor scan, and optional vertical WGSL probes. */
export async function witnessCommittedSparseFloor(device, fieldGpu, statusGpu, scene, options = {}) {
  const fieldSize = fieldGpu.size, statusSize = statusGpu.size;
  if (!Number.isSafeInteger(fieldSize) || fieldSize <= 0 || statusSize < 16) {
    throw new RangeError('invalid committed GPU buffers');
  }
  const fieldRead = device.createBuffer({ size: fieldSize, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const statusRead = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(fieldGpu, 0, fieldRead, 0, fieldSize);
    encoder.copyBufferToBuffer(statusGpu, 0, statusRead, 0, 16);
    device.queue.submit([encoder.finish()]);
    await fieldRead.mapAsync(GPUMapMode.READ);
    await statusRead.mapAsync(GPUMapMode.READ);
    const fieldBytes = fieldRead.getMappedRange().slice(0);
    const statusBytes = statusRead.getMappedRange().slice(0, 16);
    fieldRead.unmap();
    statusRead.unmap();
    const { publication, status } = decodeCommittedSparseField(fieldBytes, statusBytes);
    const floorScan = scanSparseFloorAdjacentOccupied(publication, status, {
      floorY: scene.floorY,
      glassDimensions: scene.dimensions,
      ...options,
    });
    const verticalRays = options.verticalRays === true;
    if (!verticalRays) {
      return Object.freeze({ ...floorScan, verticalRayProbe: 'not-run' });
    }
    const webgpuRayFactory = options.webgpuRayFactory
      ?? (typeof globalThis !== 'undefined' ? globalThis.window?.EngineShaderChunks?.webgpuRay : undefined);
    if (!webgpuRayFactory) {
      return Object.freeze({
        ...floorScan,
        verticalRayProbe: Object.freeze({ mode: 'unavailable', reason: 'webgpuRay factory missing' }),
      });
    }
    const verticalRayProbe = await probeCommittedSparseFloorVertical(
      device,
      fieldGpu,
      statusGpu,
      floorScan,
      scene,
      webgpuRayFactory,
      options,
    );
    return Object.freeze({
      ...floorScan,
      verticalRayProbe,
      puddleClaim: false,
    });
  } finally {
    fieldRead.destroy();
    statusRead.destroy();
  }
}