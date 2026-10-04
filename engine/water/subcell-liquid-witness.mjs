/** Diagnostic: analytic isolated sphere vs current geometric lattice occupancy. */
import { createLiquidGeometricSpec, reconstructLiquidGeometricReference } from './geometric-field.mjs';
import { sparseLatticeCoord } from './sparse-publication.mjs';
import { encloseDirectedLiquidVolumeCells } from './surface-volume.mjs';

const f32 = Math.fround;
const ISO = 0;

/** Next reconstruction must keep current iso/radius and resolve subcell phase. */
export const SUBCELL_LIQUID_NEXT_MODEL_CONSTRAINTS = Object.freeze({
  keepGeometricIso: ISO,
  keepMassEquivalentRadius: true,
  jointFloorClipRequired: true,
  trilinearCellIsCornerConvex: true,
  cellCenterPitchMustStayBelow: Object.freeze({ timesRadius: 2 / Math.sqrt(3) }),
  missingPositiveNodesImpliesZeroOccupied: true,
});

export function analyticSphereFloorCapVolumeM3(centerY, radiusM, floorY = 0) {
  if (![centerY, radiusM, floorY].every(Number.isFinite) || !(radiusM > 0)) {
    throw new RangeError('analytic sphere cap requires a positive finite radius');
  }
  const a = centerY - floorY;
  if (a >= radiusM) return 4 / 3 * Math.PI * radiusM ** 3;
  if (a <= -radiusM) return 0;
  const height = radiusM + a;
  return Math.PI * height ** 2 * (3 * radiusM - height) / 3;
}

export function cellCenterPositiveNodePitchLimitM(radiusM) {
  if (!Number.isFinite(radiusM) || !(radiusM > 0)) {
    throw new RangeError('pitch limit requires a positive radius');
  }
  return 2 * radiusM / Math.sqrt(3);
}

function axesAround(pitch, center, radiusM) {
  const lo = Math.floor((center - radiusM) / pitch) - 1;
  const hi = Math.ceil((center + radiusM) / pitch) + 1;
  if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || hi - lo < 1 || hi - lo > 7) {
    throw new RangeError('bounded f32 lattice');
  }
  const coords = [];
  for (let i = lo; i <= hi; i++) coords.push(sparseLatticeCoord(pitch, 0, 1, i));
  if (coords.length < 2 || coords.length > 8) throw new RangeError('bounded f32 lattice');
  if (coords.some((v, i) => i && !(v > coords[i - 1]))) throw new RangeError('collapsed f32 lattice');
  return Object.freeze(coords);
}

function corners(lo, hi) {
  return Array.from({ length: 8 }, (_, i) => lo.map((v, k) => (i & (1 << k) ? hi[k] : v)));
}

/**
 * Sample CURRENT reconstructLiquidGeometricReference on an f32 lattice, enclose
 * trilinear cells with joint floor clipping, and compare to the analytic cap.
 */
export function buildSubcellLiquidWitness({
  spec = createLiquidGeometricSpec(),
  pitch,
  particle,
  floorY = 0,
  iso = ISO,
} = {}) {
  if (!spec || f32(spec.radiusM) !== spec.radiusM) throw new RangeError('canonical geometric spec');
  if (!Number.isFinite(pitch) || f32(pitch) !== pitch || !(pitch > 0)
    || f32(floorY) !== floorY || f32(iso) !== iso || iso !== ISO) {
    throw new RangeError('canonical f32 pitch, floor and current geometric iso');
  }
  const pitchM = pitch, floor = floorY, isoLevel = iso;
  if (!Array.isArray(particle) || particle.length !== 3
    || particle.some(v => f32(v) !== v || !Number.isFinite(v) || Math.abs(v) > 4096)) {
    throw new RangeError('rebased canonical f32 particle');
  }
  const radiusM = spec.radiusM;
  const xs = axesAround(pitchM, particle[0], radiusM);
  const ys = axesAround(pitchM, particle[1], radiusM);
  const zs = axesAround(pitchM, particle[2], radiusM);
  const nx = xs.length, ny = ys.length, nz = zs.length;
  const queries = new Float32Array(nx * ny * nz * 4);
  let w = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, w += 4) {
    queries[w] = xs[x]; queries[w + 1] = ys[y]; queries[w + 2] = zs[z]; queries[w + 3] = 1;
  }
  const particles = new Float32Array([particle[0], particle[1], particle[2], 1]);
  const field = reconstructLiquidGeometricReference(queries, particles, spec);
  let positiveNodeCount = 0, maxNodeScalar = -spec.influenceM;
  for (let i = 0; i < field.length; i += 4) {
    maxNodeScalar = Math.max(maxNodeScalar, field[i]);
    if (field[i] > isoLevel) positiveNodeCount++;
  }
  const clipPlanes = [[0, 1, 0, f32(-floor)]];
  const enclosure = encloseDirectedLiquidVolumeCells(add => {
    for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const spaceLo = [xs[x], ys[y], zs[z]], spaceHi = [xs[x + 1], ys[y + 1], zs[z + 1]];
      const values = Array.from({ length: 8 }, (_, i) => field[(((z + ((i >> 2) & 1)) * ny
        + y + ((i >> 1) & 1)) * nx + x + (i & 1)) * 4]);
      add(values, corners(spaceLo, spaceHi), spaceLo, spaceHi);
    }
  }, { iso: isoLevel, nodeCount: nx * ny * nz, clipPlanes });
  const analyticCapVolumeM3 = analyticSphereFloorCapVolumeM3(particle[1], radiusM, floor);
  const pitchLimitM = cellCenterPositiveNodePitchLimitM(radiusM);
  const vanished = positiveNodeCount === 0 && analyticCapVolumeM3 > 0;
  return Object.freeze({
    spec, pitch: pitchM, particle: Object.freeze(particle.slice()), floorY: floor, iso: isoLevel,
    radiusM, analyticCapVolumeM3, analyticFullSphereM3: 4 / 3 * Math.PI * radiusM ** 3,
    pitchLimitM, nodeCount: nx * ny * nz, positiveNodeCount, maxNodeScalar, vanished, enclosure,
  });
}

export function particleOnF32Lattice(pitch, index, phase = [0, 0, 0]) {
  const p = f32(pitch);
  if (!Number.isFinite(pitch) || p !== pitch || !(p > 0) || !Array.isArray(index) || index.length !== 3
    || index.some(i => !Number.isSafeInteger(i) || Math.abs(i) > 4194304)
    || !Array.isArray(phase) || phase.length !== 3
    || phase.some(v => !Number.isFinite(v) || v < 0 || v >= 1)) {
    throw new RangeError('canonical lattice particle');
  }
  return Object.freeze(index.map((i, k) => f32(sparseLatticeCoord(p, 0, 1, i) + f32(phase[k] * p))));
}
