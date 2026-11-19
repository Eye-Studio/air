/** Packed static forest index ranges with conservative per-view frustum selection.
 * OFF candidate only: packs authored tree (and optional grass) index runs, culls
 * wholly outside AABBs, and merges contiguous survivors. Optional precomputed
 * hierarchy accelerates selection over the same authored unit AABBs (not a mesh
 * proxy). Flat select remains the oracle. Does NOT change host defaults, cull
 * shadow casters, carry view history, or simplify geometry. */

export const FOREST_VISIBLE_RANGES_POLICY = Object.freeze({
  maxRanges: 256,
  maxTrees: 2048,
  maxTriangles: 131072,
  maxLocalMeters: 1e6,
  f32Max: 3.4028234663852886e38,
  hierarchyMaxLeafUnits: 8,
  hierarchyMaxNodes: 4096,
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

const _out = [true, true, true, true, true, true];
const _world = [0, 0, 0, 0], _scale = [0, 0, 0, 0], _clip = [0, 0, 0, 0], _mag = [0, 0, 0, 0];
const _planes = [0, 0, 0, 0, 0, 0], _sizes = [0, 0, 0, 0, 0, 0];

/** Hot-path AABB test with caller-validated F32 matrices; reuses scratch temps. */
function boundsVisibleValidated(min, max, vp, m) {
  _out[0] = _out[1] = _out[2] = _out[3] = _out[4] = _out[5] = true;
  let uncertain = false;
  const f32Max = P.f32Max;
  for (let corner = 0; corner < 8; corner++) {
    const px = (corner & 1) ? max[0] : min[0];
    const py = (corner & 2) ? max[1] : min[1];
    const pz = (corner & 4) ? max[2] : min[2];
    _world[0] = _world[1] = _world[2] = _world[3] = 0;
    _scale[0] = _scale[1] = _scale[2] = _scale[3] = 0;
    _clip[0] = _clip[1] = _clip[2] = _clip[3] = 0;
    _mag[0] = _mag[1] = _mag[2] = _mag[3] = 0;
    for (let row = 0; row < 4; row++) {
      let w = m[row] * px + m[4 + row] * py + m[8 + row] * pz + m[12 + row];
      let s = Math.abs(m[row] * px) + Math.abs(m[4 + row] * py)
        + Math.abs(m[8 + row] * pz) + Math.abs(m[12 + row]);
      _world[row] = w;
      _scale[row] = s;
    }
    for (let row = 0; row < 4; row++) {
      let c = 0, g = 0;
      for (let col = 0; col < 4; col++) {
        const a = vp[col * 4 + row];
        c += a * _world[col];
        g += Math.abs(a) * _scale[col];
      }
      _clip[row] = c;
      _mag[row] = g;
    }
    for (let i = 0; i < 4; i++) {
      const w = _world[i], s = _scale[i], c = _clip[i], g = _mag[i];
      if (!Number.isFinite(w) || !Number.isFinite(s) || !Number.isFinite(c) || !Number.isFinite(g)
        || Math.abs(w) > f32Max || Math.abs(s) > f32Max || Math.abs(c) > f32Max || Math.abs(g) > f32Max) {
        uncertain = true;
        break;
      }
    }
    if (uncertain) break;
    _planes[0] = _clip[3] + _clip[0]; _planes[1] = _clip[3] - _clip[0];
    _planes[2] = _clip[3] + _clip[1]; _planes[3] = _clip[3] - _clip[1];
    _planes[4] = _clip[2]; _planes[5] = _clip[3] - _clip[2];
    _sizes[0] = _mag[3] + _mag[0]; _sizes[1] = _mag[3] + _mag[0];
    _sizes[2] = _mag[3] + _mag[1]; _sizes[3] = _mag[3] + _mag[1];
    _sizes[4] = _mag[2]; _sizes[5] = _mag[3] + _mag[2];
    for (let i = 0; i < 6; i++) {
      const slack = 128 * 2 ** -23 * _sizes[i] + 128 * 2 ** -126;
      if (!Number.isFinite(_planes[i]) || !Number.isFinite(slack) || !(_planes[i] < -slack))
        _out[i] = false;
    }
  }
  return uncertain || !(_out[0] || _out[1] || _out[2] || _out[3] || _out[4] || _out[5]);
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

function finalizeSelection(selected, maxRanges) {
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

function validateOrderedUnits(units) {
  if (!Array.isArray(units) || units.length < 1 || units.length > P.maxTrees + 1)
    throw RangeError('Bounded forest visible units required');
  let end = 0;
  for (const unit of units) {
    const { firstIndex, indexCount, bounds } = unit ?? {};
    if (!Number.isSafeInteger(firstIndex) || !Number.isSafeInteger(indexCount)
      || firstIndex < end || firstIndex % 3 !== 0 || indexCount <= 0 || indexCount % 3 !== 0
      || firstIndex + indexCount > P.maxTriangles * 3)
      throw RangeError('Ordered triangle-aligned forest units required');
    orderedBounds(bounds, 'unit.bounds');
    end = firstIndex + indexCount;
  }
  return units;
}

/**
 * Per-view frustum selection (flat oracle). Source order preserved; contiguous
 * survivors pack. When packed range count exceeds maxRanges, fall back to one
 * contiguous span covering every retained unit (may include culled gaps; never
 * drops visibles). Stateless: no previous view / hysteresis.
 */
export function selectForestVisibleRanges(units, viewProjection, model, {
  maxRanges = P.maxRanges,
} = {}) {
  validateOrderedUnits(units);
  if (!Number.isSafeInteger(maxRanges) || maxRanges < 1 || maxRanges > P.maxRanges)
    throw RangeError('Explicit maxRanges 1..256 required');
  validateMatrix(viewProjection, 'viewProjection');
  validateMatrix(model, 'model');

  const selected = [];
  for (const unit of units) {
    if (forestUnitVisibleInFrustum(unit.bounds, viewProjection, model))
      selected.push({ firstIndex: unit.firstIndex, indexCount: unit.indexCount });
  }
  return finalizeSelection(selected, maxRanges);
}

function unionInto(dstMin, dstMax, srcMin, srcMax) {
  for (let i = 0; i < 3; i++) {
    dstMin[i] = Math.min(dstMin[i], srcMin[i]);
    dstMax[i] = Math.max(dstMax[i], srcMax[i]);
  }
}

function centroidAxis(units, indices, begin, end) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = begin; i < end; i++) {
    const b = units[indices[i]].bounds;
    const cx = 0.5 * (b.min[0] + b.max[0]);
    const cy = 0.5 * (b.min[1] + b.max[1]);
    const cz = 0.5 * (b.min[2] + b.max[2]);
    minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
    minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
    minZ = Math.min(minZ, cz); maxZ = Math.max(maxZ, cz);
  }
  const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
  if (dx >= dy && dx >= dz) return 0;
  if (dy >= dz) return 1;
  return 2;
}

function partitionIndices(units, indices, begin, end, axis) {
  const mid = (begin + end) >> 1;
  // nth_element-style: sort subrange by centroid on axis (small N; bake once).
  const slice = indices.subarray(begin, end);
  const keyed = Array.from(slice, (unitIndex, i) => {
    const b = units[unitIndex].bounds;
    return { unitIndex, key: 0.5 * (b.min[axis] + b.max[axis]), ord: begin + i };
  });
  keyed.sort((a, b) => (a.key - b.key) || (a.ord - b.ord));
  for (let i = 0; i < keyed.length; i++) indices[begin + i] = keyed[i].unitIndex;
  // Avoid empty partitions when equal keys clump.
  let split = mid;
  if (split <= begin) split = begin + 1;
  if (split >= end) split = end - 1;
  return split;
}

/**
 * Build once per units revision: binary BVH over authored unit AABBs (mesh or
 * conservative metadata). Leaves hold unit indices; parents store exact unions.
 * Not a drawable proxy mesh. Bake is CPU-only and allocation-heavy vs select.
 */
export function buildForestVisibleHierarchy(units, {
  maxLeafUnits = P.hierarchyMaxLeafUnits,
} = {}) {
  validateOrderedUnits(units);
  if (!Number.isSafeInteger(maxLeafUnits) || maxLeafUnits < 1 || maxLeafUnits > 64)
    throw RangeError('Explicit maxLeafUnits 1..64 required');

  const bakeStarted = typeof performance !== 'undefined' && performance.now
    ? performance.now() : Date.now();
  const n = units.length;
  const indices = new Uint16Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;

  const nodeMin = [];
  const nodeMax = [];
  const nodeLeft = [];
  const nodeRight = [];
  const nodeFirst = [];
  const nodeCount = [];

  const build = (begin, end) => {
    if (nodeMin.length >= P.hierarchyMaxNodes)
      throw RangeError('Forest visibility hierarchy node budget exceeded');
    const id = nodeMin.length;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = begin; i < end; i++) {
      const b = units[indices[i]].bounds;
      unionInto(min, max, b.min, b.max);
    }
    nodeMin.push(min);
    nodeMax.push(max);
    nodeLeft.push(-1);
    nodeRight.push(-1);
    nodeFirst.push(begin);
    nodeCount.push(end - begin);
    const count = end - begin;
    if (count > maxLeafUnits) {
      const axis = centroidAxis(units, indices, begin, end);
      const split = partitionIndices(units, indices, begin, end, axis);
      const left = build(begin, split);
      const right = build(split, end);
      nodeLeft[id] = left;
      nodeRight[id] = right;
    }
    return id;
  };

  const root = build(0, n);
  const nodeCountFinal = nodeMin.length;
  const minX = new Float32Array(nodeCountFinal);
  const minY = new Float32Array(nodeCountFinal);
  const minZ = new Float32Array(nodeCountFinal);
  const maxX = new Float32Array(nodeCountFinal);
  const maxY = new Float32Array(nodeCountFinal);
  const maxZ = new Float32Array(nodeCountFinal);
  const left = new Int32Array(nodeCountFinal);
  const right = new Int32Array(nodeCountFinal);
  const first = new Int32Array(nodeCountFinal);
  const count = new Int32Array(nodeCountFinal);
  let leafCount = 0;
  for (let i = 0; i < nodeCountFinal; i++) {
    minX[i] = nodeMin[i][0]; minY[i] = nodeMin[i][1]; minZ[i] = nodeMin[i][2];
    maxX[i] = nodeMax[i][0]; maxY[i] = nodeMax[i][1]; maxZ[i] = nodeMax[i][2];
    left[i] = nodeLeft[i]; right[i] = nodeRight[i];
    first[i] = nodeFirst[i]; count[i] = nodeCount[i];
    if (left[i] < 0) leafCount++;
  }
  const bakeMs = (typeof performance !== 'undefined' && performance.now
    ? performance.now() : Date.now()) - bakeStarted;

  const hierarchy = {
    units,
    root,
    order: indices,
    minX, minY, minZ, maxX, maxY, maxZ,
    left, right, first, count,
    nodeCount: nodeCountFinal,
    leafCount,
    unitCount: n,
    maxLeafUnits,
    bake: Object.freeze({
      bakeMs,
      nodeCount: nodeCountFinal,
      leafCount,
      unitCount: n,
      maxLeafUnits,
      note: 'One-shot CPU bake over authored unit AABBs; rebuild when units/revision change. Not per-frame.',
    }),
  };
  return Object.freeze(hierarchy);
}

/** Reusable mark + stack buffers for allocation-light hierarchical select. */
export function createForestVisibilityScratch(hierarchy) {
  if (!hierarchy || !Number.isSafeInteger(hierarchy.unitCount) || hierarchy.unitCount < 1)
    throw RangeError('Forest visibility hierarchy required');
  return {
    marks: new Uint8Array(hierarchy.unitCount),
    stack: new Int32Array(Math.max(64, hierarchy.nodeCount)),
    tmpMin: [0, 0, 0],
    tmpMax: [0, 0, 0],
  };
}

/**
 * Hierarchical frustum select over precomputed unit-AABB BVH. Leaves re-test
 * authored unit bounds (same predicate as flat oracle). Ascending source index
 * order + maxRanges fallback preserved. May equal flat selection; parent culls
 * never drop a flat-visible unit (nested AABB union). Allocation-light when
 * scratch is reused across views.
 */
export function selectForestVisibleRangesHierarchical(hierarchy, viewProjection, model, {
  maxRanges = P.maxRanges,
  scratch = null,
} = {}) {
  if (!hierarchy || !Array.isArray(hierarchy.units) || !(hierarchy.order instanceof Uint16Array)
    || !(hierarchy.minX instanceof Float32Array) || !Number.isSafeInteger(hierarchy.root)
    || hierarchy.root < 0 || hierarchy.root >= hierarchy.nodeCount)
    throw RangeError('Precomputed forest visibility hierarchy required');
  const units = hierarchy.units;
  if (units.length !== hierarchy.unitCount)
    throw RangeError('Hierarchy unitCount must match units revision');
  if (!Number.isSafeInteger(maxRanges) || maxRanges < 1 || maxRanges > P.maxRanges)
    throw RangeError('Explicit maxRanges 1..256 required');
  const vp = validateMatrix(viewProjection, 'viewProjection');
  const m = validateMatrix(model, 'model');

  const work = scratch && scratch.marks?.length === hierarchy.unitCount
    && scratch.stack?.length >= hierarchy.nodeCount
    ? scratch
    : createForestVisibilityScratch(hierarchy);
  const { marks, stack, tmpMin, tmpMax } = work;
  marks.fill(0);

  let top = 0;
  stack[top++] = hierarchy.root;
  let visitedNodes = 0;
  let testedUnits = 0;
  while (top > 0) {
    const node = stack[--top];
    visitedNodes++;
    tmpMin[0] = hierarchy.minX[node];
    tmpMin[1] = hierarchy.minY[node];
    tmpMin[2] = hierarchy.minZ[node];
    tmpMax[0] = hierarchy.maxX[node];
    tmpMax[1] = hierarchy.maxY[node];
    tmpMax[2] = hierarchy.maxZ[node];
    if (!boundsVisibleValidated(tmpMin, tmpMax, vp, m)) continue;
    const childL = hierarchy.left[node];
    if (childL < 0) {
      const begin = hierarchy.first[node];
      const end = begin + hierarchy.count[node];
      for (let i = begin; i < end; i++) {
        const unitIndex = hierarchy.order[i];
        const unit = units[unitIndex];
        testedUnits++;
        if (boundsVisibleValidated(unit.bounds.min, unit.bounds.max, vp, m))
          marks[unitIndex] = 1;
      }
    } else {
      // Push right then left so left is visited first (stable, not index order).
      stack[top++] = hierarchy.right[node];
      stack[top++] = childL;
    }
  }

  const selected = [];
  for (let i = 0; i < units.length; i++) {
    if (marks[i]) selected.push({ firstIndex: units[i].firstIndex, indexCount: units[i].indexCount });
  }
  const result = finalizeSelection(selected, maxRanges);
  return Object.freeze({
    ranges: result.ranges,
    selectedUnitCount: result.selectedUnitCount,
    packedRangeCount: result.packedRangeCount,
    fallback: result.fallback,
    maxRanges: result.maxRanges,
    hierarchyStats: Object.freeze({
      visitedNodes,
      testedUnits,
      nodeCount: hierarchy.nodeCount,
      mode: 'hierarchy',
    }),
  });
}

/** True when hierarchical ranges cover every flat-selected unit (superset OK). */
export function forestVisibleRangesCover(flat, hierarchical) {
  if (!flat?.ranges || !hierarchical?.ranges) throw TypeError('Selection results required');
  if (hierarchical.selectedUnitCount < flat.selectedUnitCount) return false;
  // Exact range list equality is strongest; otherwise require hierarchical
  // fallback/span or packed ranges to cover each flat range's index span.
  if (flat.ranges.length === hierarchical.ranges.length
    && flat.ranges.every((r, i) => r.firstIndex === hierarchical.ranges[i].firstIndex
      && r.indexCount === hierarchical.ranges[i].indexCount))
    return true;
  const covers = (ranges, firstIndex, indexCount) => ranges.some(r =>
    r.firstIndex <= firstIndex && r.firstIndex + r.indexCount >= firstIndex + indexCount);
  return flat.ranges.every(r => covers(hierarchical.ranges, r.firstIndex, r.indexCount));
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
