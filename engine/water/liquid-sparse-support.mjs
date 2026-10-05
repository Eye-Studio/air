const f32 = Math.fround;
const MAX_INDEX = 0x7fffff;
const MAX_PARTICLES = 8192;
const MAX_TILES = 1048576;
const MAX_REFERENCES = 16777216;

/**
 * CPU reference/diagnostic for sparse liquid support tile planning.
 * Not particle readback, GPU upload, iso/forces/optics, or mass conservation.
 *
 * Coverage semantics (inclusive AABB, shared boundary ownership):
 * - Each particle conservatively covers the axis-aligned box
 *   [p - supportRadius, p + supportRadius] on x/y/z (inclusive).
 * - Lattice nodes live on one global integer grid: coord(i) = f32(pitch * i).
 * - Tile T = (tx,ty,tz) owns global node indices
 *   [T*tileCells, (T+1)*tileCells] inclusive per axis (tileCells+1 nodes).
 *   Adjacent tiles therefore share the face/edge/corner boundary nodes with
 *   identical f32 coordinates; ownership is duplicated, never exclusive-split.
 * - Tile references include a one-node conservative halo on both support faces.
 *   This supplies every duplicate boundary node with the same contributors,
 *   including support faces exactly on a tile boundary. lowerIndex(v) is the
 *   greatest i with coord(i) <= v; the halo also covers interpolation cells.
 * - Rejects on invalid/nonfinite/overflow/capacity; never truncates or coarsens.
 * - planarFilm uses [x,z,volume,0] deposits, ignores volume as a coordinate,
 *   and fixes tile.y=0. The same halo/coverage applies only on x/z.
 */
export function planLiquidSupportTiles({
  positions,
  count,
  pitch,
  supportRadius,
  tileCells = 8,
  maxTiles,
  maxReferences,
  planarFilm = false,
} = {}) {
  const step = f32(pitch);
  const support = f32(supportRadius);
  if (!Number.isFinite(pitch) || !Number.isFinite(supportRadius)
    || !(step > 0) || !(support > 0) || !Number.isFinite(step) || !Number.isFinite(support)
    || !Number.isInteger(tileCells) || tileCells < 2 || tileCells > 16
    || !Number.isInteger(maxTiles) || maxTiles < 0 || maxTiles > MAX_TILES
    || !Number.isInteger(maxReferences) || maxReferences < 0 || maxReferences > MAX_REFERENCES
    || !Number.isInteger(count) || count < 0 || count > MAX_PARTICLES
    || typeof planarFilm !== 'boolean') {
    throw new RangeError('invalid liquid support tile metric or capacity');
  }
  if (!(positions instanceof Float32Array) || positions.length % 4
    || positions.length < count * 4 || positions.length > MAX_PARTICLES * 4) {
    throw new TypeError('liquid support tiles require finite local vec4 particles');
  }
  for (let i = 0; i < count * 4; i++) {
    if (!Number.isFinite(positions[i])) {
      throw new TypeError('liquid support tiles require finite local vec4 particles');
    }
  }
  if (planarFilm) {
    for (let i = 0; i < count * 4; i += 4) {
      if (positions[i + 2] < 2 ** -126 || positions[i + 3] !== 0
        || support < 32 * 2 ** -23 * Math.abs(positions[i])
        || support < 32 * 2 ** -23 * Math.abs(positions[i + 1])) {
        throw new RangeError('planar film requires normal volume, zero padding and resolved footprint');
      }
    }
  }

  const coordinate = index => f32(step * index);
  const scalar = new Float32Array(1), bits = new Uint32Array(scalar.buffer);
  // All finite f32 values are integer multiples of 2^-149. Unlike f64 sums,
  // this comparison retains tiny support radii next to large coordinates.
  const units = value => {
    scalar[0] = value;
    const word = bits[0], exponent = (word >>> 23) & 255;
    const mantissa = (word & 0x7fffff) | (exponent ? 0x800000 : 0);
    const magnitude = BigInt(mantissa) << BigInt(exponent ? exponent - 1 : 0);
    return word >>> 31 ? -magnitude : magnitude;
  };
  const supportUnits = units(support), envelope = units(4096);
  const lowerIndex = (value, exact) => {
    let i = Math.floor(value / step);
    const limit = MAX_INDEX - tileCells - 2;
    if (!Number.isSafeInteger(i) || Math.abs(i) > limit + 4) {
      throw new RangeError('liquid support tiles exceed exact integer lattice');
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      const here = coordinate(i), next = coordinate(i + 1);
      if (!Number.isFinite(here) || !Number.isFinite(next) || next <= here) {
        throw new RangeError('liquid support tile f32 nodes overflow or collapse');
      }
      if (units(here) > exact) i--;
      else if (units(next) <= exact) i++;
      else {
        if (Math.abs(i) > limit) throw new RangeError('liquid support tiles exceed exact integer lattice');
        return i;
      }
    }
    throw new RangeError('liquid support lattice correction exhausted');
  };

  /** @type {Map<string, number[]>} */
  const tiles = new Map();
  let referenceCount = 0;
  let candidateWork = 0;

  for (let p = 0; p < count; p++) {
    const base = p * 4;
    const min = [0, 0, 0];
    const max = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      if (planarFilm && k === 1) continue;
      const point = positions[base + (planarFilm && k === 2 ? 1 : k)];
      const low = point - support;
      const high = point + support;
      const pointUnits = units(point);
      const lowUnits = pointUnits - supportUnits, highUnits = pointUnits + supportUnits;
      if (lowUnits < -envelope || highUnits > envelope) {
        throw new RangeError('liquid support tiles require rebased local coordinates');
      }
      min[k] = Math.floor((lowerIndex(low, lowUnits) - 1) / tileCells);
      max[k] = Math.floor((lowerIndex(high, highUnits) + 1) / tileCells);
      if (!Number.isSafeInteger(min[k]) || !Number.isSafeInteger(max[k]) || max[k] < min[k]) {
        throw new RangeError('liquid support tiles exceed exact integer lattice');
      }
    }
    const work = (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1);
    if (!Number.isSafeInteger(work) || work > maxReferences - referenceCount
      || work > MAX_REFERENCES - candidateWork) {
      throw new RangeError('liquid support tile reference capacity exceeded');
    }
    candidateWork += work;
    referenceCount += work;

    for (let z = min[2]; z <= max[2]; z++) {
      for (let y = min[1]; y <= max[1]; y++) {
        for (let x = min[0]; x <= max[0]; x++) {
          const key = `${x},${y},${z}`;
          let list = tiles.get(key);
          if (!list) {
            if (tiles.size >= maxTiles) {
              throw new RangeError('liquid support tile capacity exceeded');
            }
            for (const t of planarFilm ? [x, z] : [x, y, z]) {
              const start = t * tileCells;
              for (let n = 0; n < tileCells; n++) {
                const a = coordinate(start + n);
                const c = coordinate(start + n + 1);
                if (!Number.isFinite(a) || !Number.isFinite(c) || !(c > a)) {
                  throw new RangeError('liquid support tile f32 nodes overflow or collapse');
                }
              }
            }
            list = [];
            tiles.set(key, list);
          }
          list.push(p);
        }
      }
    }
  }

  const sorted = [...tiles.entries()]
    .map(([key, particles]) => {
      const [x, y, z] = key.split(',').map(Number);
      particles.sort((a, b) => a - b);
      return { x, y, z, particles };
    })
    .sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);

  const tileCount = sorted.length;
  if (tileCount > maxTiles || referenceCount > maxReferences) {
    throw new RangeError('liquid support tile capacity exceeded');
  }

  const tileCoords = new Int32Array(tileCount * 3);
  const offsets = new Uint32Array(tileCount + 1);
  const indices = new Uint32Array(referenceCount);
  let cursor = 0;
  for (let i = 0; i < tileCount; i++) {
    const tile = sorted[i];
    tileCoords[i * 3] = tile.x;
    tileCoords[i * 3 + 1] = tile.y;
    tileCoords[i * 3 + 2] = tile.z;
    offsets[i] = cursor;
    for (let j = 0; j < tile.particles.length; j++) {
      indices[cursor++] = tile.particles[j];
    }
  }
  offsets[tileCount] = cursor;
  if (cursor !== referenceCount) {
    throw new RangeError('liquid support tile reference count mismatch');
  }

  return Object.freeze({
    pitch: step,
    supportRadius: support,
    tileCells,
    planarFilm,
    count,
    tileCount,
    referenceCount,
    requiredTiles: tileCount,
    requiredReferences: referenceCount,
    maxTiles,
    maxReferences,
    axisNodes: tileCells + 1,
    nodesPerTile: (tileCells + 1) ** (planarFilm ? 2 : 3),
    tileCoords,
    offsets,
    indices,
  });
}
