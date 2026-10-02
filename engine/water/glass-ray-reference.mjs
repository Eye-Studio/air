/**
 * Independent CPU f64 oracle for finite hollow glass-cylinder optical boundaries.
 * Local Y-up frame. dims = [rin, rout, height, bottom].
 * Surfaces: outer/inner walls, outer/inner bottoms, top rim annulus.
 * Not a collision capsule/solid cylinder; does not claim to resolve f32 shader ambiguity.
 */

function isVec3(v) {
  return Array.isArray(v) && v.length === 3 && Array.from(v).every(Number.isFinite);
}

function validateDims(dims) {
  if (!Array.isArray(dims) || dims.length !== 4 || !Array.from(dims).every(Number.isFinite)) {
    throw new TypeError('dims must be a finite array4 [rin, rout, height, bottom]');
  }
  const [rin, rout, height, bottom] = dims;
  if (!(rin > 0 && rout > rin && height > bottom && bottom > 0)) {
    throw new RangeError('dims require finite rin>0, rout>rin, height>bottom>0');
  }
  return dims;
}

/** Stable roots using an independent perpendicular-distance discriminant. */
function cylinderTimes(ox, oz, dx, dz, radius) {
  const a = dx * dx + dz * dz;
  if (!(a > 0)) return [];
  // (r^2 - R^2) = (r - R)(r + R) avoids cancellation when r ≈ R.
  const r0 = Math.hypot(ox, oz);
  const c = (r0 - radius) * (r0 + radius);
  const h = ox * dx + oz * dz;
  const cross = ox * dz - oz * dx;
  const disc = a * radius * radius - cross * cross;
  const tClosest = -h / a;
  if (disc < 0) return [];
  const sqrtDisc = Math.sqrt(Math.max(0, disc));
  const q = -(h + (h < 0 ? -sqrtDisc : sqrtDisc));
  if (q === 0) return Number.isFinite(tClosest) ? [tClosest] : [];
  const t0 = q / a;
  const t1 = c / q;
  const roots = [];
  if (Number.isFinite(t0)) roots.push(t0);
  if (Number.isFinite(t1) && t1 !== t0) roots.push(t1);
  return roots;
}

function radialNormal(x, z, inward) {
  const len = Math.hypot(x, z);
  if (!(len > 0)) return null;
  const s = inward ? -1 / len : 1 / len;
  return [x * s, 0, z * s];
}

function consider(hits, candidate) {
  if (!candidate || !(candidate.t > hits.tMin) || !Number.isFinite(candidate.t)) return;
  if (!candidate.normal || !candidate.normal.every(Number.isFinite)) return;
  if (hits.best === null || candidate.t < hits.best.t) hits.best = candidate;
}

/**
 * Nearest strict t > tMin finite glass boundary, or null.
 * @param {number[]} ro origin
 * @param {number[]} rd direction (need not be unit; t is along rd)
 * @param {number[]} dims [rin, rout, height, bottom]
 * @param {number} [tMin=0]
 * @returns {{t:number, normal:number[], feature:string}|null}
 */
export function intersectGlassBoundary(ro, rd, dims, tMin = 0) {
  if (!isVec3(ro) || !isVec3(rd)) throw new TypeError('ro and rd must be finite array3');
  if (!(rd[0] !== 0 || rd[1] !== 0 || rd[2] !== 0)) throw new RangeError('rd must be nonzero');
  if (!Number.isFinite(tMin)) throw new RangeError('tMin must be finite');
  const [rin, rout, height, bottom] = validateDims(dims);

  const hits = { best: null, tMin };
  const ox = ro[0], oy = ro[1], oz = ro[2];
  const dx = rd[0], dy = rd[1], dz = rd[2];

  for (const t of cylinderTimes(ox, oz, dx, dz, rout)) {
    const y = oy + t * dy;
    if (y < 0 || y > height) continue;
    const x = ox + t * dx;
    const z = oz + t * dz;
    const normal = radialNormal(x, z, false);
    consider(hits, normal && { t, normal, feature: 'outer-wall' });
  }

  for (const t of cylinderTimes(ox, oz, dx, dz, rin)) {
    const y = oy + t * dy;
    if (y < bottom || y > height) continue;
    const x = ox + t * dx;
    const z = oz + t * dz;
    const normal = radialNormal(x, z, true);
    consider(hits, normal && { t, normal, feature: 'inner-wall' });
  }

  if (dy !== 0) {
    const tOuterBottom = (0 - oy) / dy;
    if (tOuterBottom > tMin) {
      const x = ox + tOuterBottom * dx;
      const z = oz + tOuterBottom * dz;
      if (x * x + z * z <= rout * rout) {
        consider(hits, { t: tOuterBottom, normal: [0, -1, 0], feature: 'outer-bottom' });
      }
    }

    const tInnerBottom = (bottom - oy) / dy;
    if (tInnerBottom > tMin) {
      const x = ox + tInnerBottom * dx;
      const z = oz + tInnerBottom * dz;
      if (x * x + z * z <= rin * rin) {
        consider(hits, { t: tInnerBottom, normal: [0, 1, 0], feature: 'inner-bottom' });
      }
    }

    const tRim = (height - oy) / dy;
    if (tRim > tMin) {
      const x = ox + tRim * dx;
      const z = oz + tRim * dz;
      const r2 = x * x + z * z;
      if (r2 >= rin * rin && r2 <= rout * rout) {
        consider(hits, { t: tRim, normal: [0, 1, 0], feature: 'rim' });
      }
    }
  }

  return hits.best;
}
