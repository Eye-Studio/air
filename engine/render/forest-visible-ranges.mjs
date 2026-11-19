/** Packed static forest index ranges with conservative per-view frustum selection.
 * OFF candidate only: packs authored tree (and optional grass) index runs, culls
 * wholly outside AABBs, and merges contiguous survivors. Does NOT change host
 * defaults, cull shadow casters, carry view history, or simplify geometry. */

export const FOREST_VISIBLE_RANGES_POLICY = Object.freeze({
  maxRanges: 256,
  maxTrees: 2048,
  maxTriangles: 131072,
  maxLocalMeters: 1e6,
  f32Max: 3.4028234663852886e38,
});

const P = FOREST_VISIBLE_RANGES_POLICY;
const shared = a => Object.prototype.toString.call(a.buffer) === '[object SharedArrayBuffer]';
const finite3 = v => (Array.isArray(v) || ArrayBuffer.isView(v))
  && v.length === 3 && [...v].every(Number.isFinite);

function vector3(value, label) {
  const out = Array.isArray(value) || ArrayBuffer.isView(value)
    ? Array.from(value)
    : ['x', 'y', 'z'].map(k => value?.[k]);
  if (out.length !== 3 || !out.every(Number.isFinite)) throw TypeError(`Finite ${label} vec3 required`);
  return out;
}

function orderedBounds(bounds, label) {
  const min = vector3(bounds?.min, `${label}.min`);
  const max = vector3(bounds?.max, `${label}.max`);
  if (min.some((v, i) => v > max[i])) throw RangeError(`Ordered ${label} required`);
  if ([...min, ...max].some(v => Math.abs(v) > P.maxLocalMeters))
    throw RangeError(`${label} must stay mesh-local metres`);
  return { min, max };
}

function validateMatrix(m, label) {
  if (!(m instanceof Float32Array) || shared(m) || m.length !== 16 || !m.every(Number.isFinite))
    throw RangeError(`Finite F32 column-major ${label} required`);
  return m;
}

/** True authored AABB from uploaded/mesh-local F32 positions for one index run. */
export function measureForestIndexBounds(mesh, firstIndex, indexCount) {
  const { positions, indices } = mesh ?? {};
  if (!(positions instanceof Float32Array) || shared(positions) || positions.length % 3
    || !(indices instanceof Uint32Array) || shared(indices)
    || !Number.isSafeInteger(firstIndex) || !Number.isSafeInteger(indexCount)
    || firstIndex < 0 || indexCount <= 0 || indexCount % 3 !== 0
    || firstIndex + indexCount > indices.length
    || indexCount / 3 > P.maxTriangles)
    throw RangeError('Bounded finite F32 indexed triangle run required');
  const vertices = positions.length / 3;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = firstIndex; i < firstIndex + indexCount; i++) {
    const index = indices[i];
    if (!Number.isSafeInteger(index) || index < 0 || index >= vertices)
      throw RangeError('Forest index outside vertices');
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[index * 3 + axis];
      if (!Number.isFinite(value) || Math.abs(value) > P.maxLocalMeters)
        throw RangeError('Finite mesh-local forest positions required');
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  return { min, max };
}

/** Conservative metadata AABB (east/up/south). Proof pad = radius * sqrt(2). */
export function forestTreeConservativeBounds(tree) {
  if (!tree || typeof tree !== 'object') throw TypeError('Tree metadata required');
  const { east, north, height, radius, groundHeight = 0 } = tree;
  if (![east, north, height, radius, groundHeight].every(Number.isFinite)
    || height <= 0 || radius <= 0 || height > 200 || radius > 20
    || Math.abs(east) > P.maxLocalMeters || Math.abs(north) > P.maxLocalMeters
    || Math.abs(groundHeight) > 200)
    throw RangeError('Finite authored tree east/north/height/radius/groundHeight required');
  const z = -north;
  const pad = radius * Math.SQRT2;
  return {
    min: [east - pad, groundHeight, z - pad],
    max: [east + pad, groundHeight + height, z + pad],
  };
}

/**
 * Build immutable per-tree (optional grass) units in source index order.
 * Prefers true vertex bounds; `boundsMode:'conservative'` uses metadata AABBs.
 */
export function buildForestVisibleUnits({
  mesh, trees, grassRange = null, boundsMode = 'authored',
} = {}) {
  if (!Array.isArray(trees) || trees.length < 1 || trees.length > P.maxTrees)
    throw RangeError('Bounded forest tree list required');
  if (!(mesh?.indices instanceof Uint32Array) || shared(mesh.indices)
    || mesh.indices.length % 3 || mesh.indices.length / 3 > P.maxTriangles)
    throw RangeError('Bounded finite forest index buffer required');
  if (boundsMode !== 'authored' && boundsMode !== 'conservative')
    throw TypeError('boundsMode must be authored or conservative');

  const units = [];
  let end = 0;
  for (let i = 0; i < trees.length; i++) {
    const tree = trees[i];
    const firstIndex = tree?.indexStart, indexCount = tree?.indexCount;
    if (!Number.isSafeInteger(firstIndex) || !Number.isSafeInteger(indexCount)
      || firstIndex < end || firstIndex % 3 !== 0 || indexCount <= 0 || indexCount % 3 !== 0
      || firstIndex + indexCount > mesh.indices.length)
      throw RangeError('Forest trees must be ordered non-overlapping triangle index runs');
    const bounds = boundsMode === 'authored'
      ? measureForestIndexBounds(mesh, firstIndex, indexCount)
      : orderedBounds(forestTreeConservativeBounds(tree), `tree[${i}]`);
    units.push(Object.freeze({
      kind: 'tree',
      id: tree.id ?? i,
      firstIndex,
      indexCount,
      bounds: Object.freeze({
        min: Object.freeze(bounds.min.slice()),
        max: Object.freeze(bounds.max.slice()),
      }),
    }));
    end = firstIndex + indexCount;
  }

  if (grassRange != null) {
    const firstIndex = grassRange.start ?? grassRange.firstIndex;
    const indexCount = grassRange.count ?? grassRange.indexCount;
    if (!Number.isSafeInteger(firstIndex) || !Number.isSafeInteger(indexCount)
      || firstIndex < end || firstIndex % 3 !== 0 || indexCount <= 0 || indexCount % 3 !== 0
      || firstIndex + indexCount > mesh.indices.length)
      throw RangeError('Grass range must follow trees as a triangle-aligned index run');
    const bounds = measureForestIndexBounds(mesh, firstIndex, indexCount);
    units.push(Object.freeze({
      kind: 'grass',
      id: 'grass',
      firstIndex,
      indexCount,
      bounds: Object.freeze({
        min: Object.freeze(bounds.min.slice()),
        max: Object.freeze(bounds.max.slice()),
      }),
    }));
  }

  return Object.freeze(units);
}

/** Conservative WebGPU clip AABB test (same inequalities as mesh-clusters). */
export function forestUnitVisibleInFrustum(bounds, viewProjection, model) {
  const { min, max } = orderedBounds(bounds, 'bounds');
  const vp = validateMatrix(viewProjection, 'viewProjection');
  const m = validateMatrix(model, 'model');
  const outside = [true, true, true, true, true, true];
  let uncertain = false;
  for (let corner = 0; corner < 8; corner++) {
    const p = [0, 1, 2].map(i => (corner & (1 << i)) ? max[i] : min[i]);
    p.push(1);
    const world = [0, 0, 0, 0], scale = [0, 0, 0, 0], clip = [0, 0, 0, 0], magnitude = [0, 0, 0, 0];
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
      const term = m[col * 4 + row] * p[col];
      world[row] += term;
      scale[row] += Math.abs(term);
    }
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
      clip[row] += vp[col * 4 + row] * world[col];
      magnitude[row] += Math.abs(vp[col * 4 + row]) * scale[col];
    }
    if (![...world, ...scale, ...clip, ...magnitude].every(v => Number.isFinite(v) && Math.abs(v) <= P.f32Max)) {
      uncertain = true;
      break;
    }
    const planes = [
      clip[3] + clip[0], clip[3] - clip[0],
      clip[3] + clip[1], clip[3] - clip[1],
      clip[2], clip[3] - clip[2],
    ];
    const sizes = [
      magnitude[3] + magnitude[0], magnitude[3] + magnitude[0],
      magnitude[3] + magnitude[1], magnitude[3] + magnitude[1],
      magnitude[2], magnitude[3] + magnitude[2],
    ];
    for (let i = 0; i < 6; i++) {
      const slack = 128 * 2 ** -23 * sizes[i] + 128 * 2 ** -126;
      if (!Number.isFinite(planes[i]) || !Number.isFinite(slack) || !(planes[i] < -slack))
        outside[i] = false;
    }
  }
  return uncertain || !outside.some(Boolean);
}

function packRanges(selected) {
  const ranges = [];
  for (const unit of selected) {
    const previous = ranges.at(-1);
    if (previous && previous.firstIndex + previous.indexCount === unit.firstIndex)
      previous.indexCount += unit.indexCount;
    else ranges.push({ firstIndex: unit.firstIndex, indexCount: unit.indexCount });
  }
  return ranges;
}

function spanFallback(selected) {
  if (!selected.length) return [];
  const first = selected[0].firstIndex;
  const last = selected[selected.length - 1];
  return [{ firstIndex: first, indexCount: last.firstIndex + last.indexCount - first }];
}

/**
 * Per-view frustum selection. Source order preserved; contiguous survivors pack.
 * When packed range count exceeds maxRanges, fall back to one contiguous span
 * covering every retained unit (may include culled gaps; never drops visibles).
 * Stateless: no previous view / hysteresis.
 */
export function selectForestVisibleRanges(units, viewProjection, model, {
  maxRanges = P.maxRanges,
} = {}) {
  if (!Array.isArray(units) || units.length > P.maxTrees + 1)
    throw RangeError('Bounded forest visible units required');
  if (!Number.isSafeInteger(maxRanges) || maxRanges < 1 || maxRanges > P.maxRanges)
    throw RangeError('Explicit maxRanges 1..256 required');
  validateMatrix(viewProjection, 'viewProjection');
  validateMatrix(model, 'model');

  let end = 0;
  const selected = [];
  for (const unit of units) {
    const { firstIndex, indexCount, bounds } = unit ?? {};
    if (!Number.isSafeInteger(firstIndex) || !Number.isSafeInteger(indexCount)
      || firstIndex < end || firstIndex % 3 !== 0 || indexCount <= 0 || indexCount % 3 !== 0
      || firstIndex + indexCount > P.maxTriangles * 3)
      throw RangeError('Ordered triangle-aligned forest units required');
    orderedBounds(bounds, 'unit.bounds');
    end = firstIndex + indexCount;
    if (forestUnitVisibleInFrustum(bounds, viewProjection, model))
      selected.push({ firstIndex, indexCount });
  }

  const packed = packRanges(selected);
  if (packed.length <= maxRanges) {
    return Object.freeze({
      ranges: Object.freeze(packed.map(r => Object.freeze({ ...r }))),
      selectedUnitCount: selected.length,
      packedRangeCount: packed.length,
      fallback: false,
      maxRanges,
    });
  }
  const fallbackRanges = spanFallback(selected);
  return Object.freeze({
    ranges: Object.freeze(fallbackRanges.map(r => Object.freeze({ ...r }))),
    selectedUnitCount: selected.length,
    packedRangeCount: packed.length,
    fallback: true,
    maxRanges,
  });
}

/** Full-mesh range covering every unit (shadow / default upload path helper). */
export function forestFullIndexRange(units) {
  if (!Array.isArray(units) || !units.length) throw RangeError('Forest units required');
  const first = units[0].firstIndex;
  const last = units[units.length - 1];
  return Object.freeze({
    firstIndex: first,
    indexCount: last.firstIndex + last.indexCount - first,
  });
}
