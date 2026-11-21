/** Isolated OFF-by-default forest hierarchical LOD
 * (high / simplified / voxel-brick / farthest aggregate-proxy).
 * Platform-neutral projected-error selection with conservative bounds and hysteresis.
 * Voxel bricks are selectable only when occupancy is triangle-SAT certified
 * (AABB enumeration alone / coarse tree boxes are rejected).
 * Missing certified voxel at a parent descends when simplified would hide
 * eligible certified child voxels. Not frustum-only culling or shadow-caster policy.
 * Camera-visible selection must never become the static Sun caster list. */

/** Atlas occupancy token required for selectable voxel ranges. */
export const FOREST_LOD_VOXEL_OCCUPANCY = 'triangle-sat';
export const FOREST_LOD_VOXEL_ERROR_METHOD = 'sat-cell-diagonal+f32';
/** Opt-in host command budget for loopback Forest QA (rigid Pro drawIndexed cap subset). */
export const FOREST_LOD_HOST_MAX_RANGES = 32;
/** Fixed opt-in voxel cell pitch in metres; oversized nodes decline rather than coarsen. */
export const FOREST_LOD_VOXEL_CELL_METERS = 2;

export const FOREST_LOD_ENABLED_DEFAULT = false;
export const FOREST_LOD_OPEN_STAGES = Object.freeze([]);
export const FOREST_LOD_REPRESENTATIONS = Object.freeze(['high', 'simplified', 'voxel', 'aggregate']);
/** Immutable shared-geometry certificate for the prepared CPU selector hot path. */
export const FOREST_LOD_PREPARED_VERSION = 'forest-lod-prepared-geometry-v1';
const preparedGeometry = new WeakMap();

/** Loopback-only Forest QA variants: default budgets vs matched tier-cap for later GPU profiling. */
export const FOREST_LOD_QA_VARIANTS = Object.freeze({
  default: Object.freeze({
    enabled: true,
    variant: 'default',
    maxPixelError: 2,
    maxRanges: FOREST_LOD_HOST_MAX_RANGES,
    voxelCellSizeMeters: FOREST_LOD_VOXEL_CELL_METERS,
  }),
  tierCap: Object.freeze({
    enabled: true,
    variant: 'tierCap',
    maxPixelError: 4,
    maxRanges: FOREST_LOD_HOST_MAX_RANGES,
    voxelCellSizeMeters: FOREST_LOD_VOXEL_CELL_METERS,
    voxelMaxAtlasTriangles: 49152,
    aggregateMaxAtlasTriangles: 12288,
    aggregateChunkMeters: 24,
  }),
});

/**
 * Single loopback-only, default-off Forest QA selector.
 * Wires createScene(includeLodRepresentations) and createWorld(forestLod) together.
 */
export function resolveForestLodQa({ hostname, search } = {}) {
  const loopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  const params = new URLSearchParams(search ?? '');
  if (!loopback || params.getAll('forestLod').length !== 1) {
    return Object.freeze({
      enabled: false, variant: 'off',
      includeLodRepresentations: false, forestLod: null,
    });
  }
  const value = params.get('forestLod');
  if (value === 'default' || value === '1') {
    const forestLod = { ...FOREST_LOD_QA_VARIANTS.default };
    return Object.freeze({
      enabled: true, variant: 'default',
      includeLodRepresentations: true, forestLod: Object.freeze(forestLod),
    });
  }
  if (value === 'tierCap') {
    const forestLod = { ...FOREST_LOD_QA_VARIANTS.tierCap };
    return Object.freeze({
      enabled: true, variant: 'tierCap',
      includeLodRepresentations: true, forestLod: Object.freeze(forestLod),
    });
  }
  return Object.freeze({
    enabled: false, variant: 'off',
    includeLodRepresentations: false, forestLod: null,
  });
}

const MAX_TREES = 4096, MAX_NODES = 4096, MAX_LEAF_TREES = 32;
/** Hard global index-run cap (matches rigid Pro drawIndexed bound). */
export const FOREST_LOD_MAX_RANGES = 256;
const MAX_RANGES = FOREST_LOD_MAX_RANGES;
const shared = a => Object.prototype.toString.call(a?.buffer) === '[object SharedArrayBuffer]';
const vector = a => Array.isArray(a) && a.length === 3 && Array.from(a).every(Number.isFinite);
const bits = new DataView(new ArrayBuffer(8));
function nextUp(value) {
  if (value === Infinity) return value;
  if (value === 0) return Number.MIN_VALUE;
  bits.setFloat64(0, value, true);
  const key = bits.getBigUint64(0, true);
  bits.setBigUint64(0, value > 0 ? key + 1n : key - 1n, true);
  return bits.getFloat64(0, true);
}
const nextDown = value => -nextUp(-value);

function freezeBounds(min, max) {
  return Object.freeze({ min: Object.freeze(min.slice()), max: Object.freeze(max.slice()) });
}

function unionBounds(a, b) {
  return {
    min: a.min.map((v, i) => Math.min(v, b.min[i])),
    max: a.max.map((v, i) => Math.max(v, b.max[i])),
  };
}

function treeBoundsFromMesh(tree, positions, indices) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const end = tree.indexStart + tree.indexCount;
  for (let i = tree.indexStart; i < end; i++) {
    const base = indices[i] * 3;
    for (let a = 0; a < 3; a++) {
      const v = positions[base + a];
      min[a] = Math.min(min[a], v);
      max[a] = Math.max(max[a], v);
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite))
    throw RangeError('Finite forest tree mesh bounds required');
  return freezeBounds(min, max);
}

function mergeIndexRuns(ranges) {
  const ordered = ranges.slice().sort((a, b) => a.firstIndex - b.firstIndex);
  const out = [];
  for (const range of ordered) {
    const previous = out.at(-1);
    if (previous && previous.firstIndex + previous.indexCount === range.firstIndex)
      previous.indexCount += range.indexCount;
    else out.push({ firstIndex: range.firstIndex, indexCount: range.indexCount });
  }
  return out;
}

function leafRecords(trees, positions, indices) {
  return trees.map((tree, treeIndex) => {
    if (!Number.isSafeInteger(tree.indexStart) || !Number.isSafeInteger(tree.indexCount)
      || tree.indexStart < 0 || tree.indexCount <= 0 || tree.indexCount % 3
      || !Number.isFinite(tree.east) || !Number.isFinite(tree.north) || !Number.isFinite(tree.radius)
      || !Number.isFinite(tree.height))
      throw RangeError('Finite forest tree LOD records required');
    const simplified = tree.simplified;
    if (!simplified || !Number.isSafeInteger(simplified.firstIndex) || !Number.isSafeInteger(simplified.indexCount)
      || simplified.firstIndex < 0 || simplified.indexCount <= 0 || simplified.indexCount % 3
      || !Number.isFinite(simplified.errorBoundMeters) || simplified.errorBoundMeters < 0
      || simplified.errorCertified !== true)
      throw RangeError('Certified simplified forest LOD representation required');
    const bounds = treeBoundsFromMesh(tree, positions, indices);
    return Object.freeze({
      treeIndex,
      east: tree.east,
      north: tree.north,
      bounds,
      high: Object.freeze({ firstIndex: tree.indexStart, indexCount: tree.indexCount }),
      simplified: Object.freeze({
        firstIndex: simplified.firstIndex,
        indexCount: simplified.indexCount,
        errorBoundMeters: simplified.errorBoundMeters,
        errorCertified: true,
      }),
    });
  });
}

function buildNode(leaves, depth, nodeId, maxLeafTrees) {
  if (leaves.length <= 0) throw RangeError('Forest LOD node requires leaves');
  let bounds = { min: leaves[0].bounds.min.slice(), max: leaves[0].bounds.max.slice() };
  let error = 0;
  for (const leaf of leaves) {
    bounds = unionBounds(bounds, leaf.bounds);
    error = Math.max(error, leaf.simplified.errorBoundMeters);
  }
  const highRanges = mergeIndexRuns(leaves.map(l => ({ ...l.high })));
  const simplifiedRanges = mergeIndexRuns(leaves.map(l => ({
    firstIndex: l.simplified.firstIndex,
    indexCount: l.simplified.indexCount,
  })));
  if (leaves.length <= maxLeafTrees || depth >= 24) {
    return Object.freeze({
      id: nodeId,
      kind: 'leaf',
      bounds: freezeBounds(bounds.min, bounds.max),
      errorBoundMeters: error,
      errorCertified: true,
      treeIndices: Object.freeze(leaves.map(l => l.treeIndex)),
      highRanges: Object.freeze(highRanges.map(r => Object.freeze(r))),
      simplifiedRanges: Object.freeze(simplifiedRanges.map(r => Object.freeze(r))),
      children: null,
    });
  }
  const axis = depth & 1;
  const sorted = leaves.slice().sort((a, b) => {
    const da = axis === 0 ? a.east - b.east : a.north - b.north;
    if (da !== 0) return da;
    return a.treeIndex - b.treeIndex;
  });
  const mid = Math.max(1, sorted.length >> 1);
  const leftLeaves = sorted.slice(0, mid);
  const rightLeaves = sorted.slice(mid);
  if (rightLeaves.length === 0) {
    return Object.freeze({
      id: nodeId,
      kind: 'leaf',
      bounds: freezeBounds(bounds.min, bounds.max),
      errorBoundMeters: error,
      errorCertified: true,
      treeIndices: Object.freeze(leaves.map(l => l.treeIndex)),
      highRanges: Object.freeze(highRanges.map(r => Object.freeze(r))),
      simplifiedRanges: Object.freeze(simplifiedRanges.map(r => Object.freeze(r))),
      children: null,
    });
  }
  const left = buildNode(leftLeaves, depth + 1, nodeId * 2 + 1, maxLeafTrees);
  const right = buildNode(rightLeaves, depth + 1, nodeId * 2 + 2, maxLeafTrees);
  return Object.freeze({
    id: nodeId,
    kind: 'split',
    bounds: freezeBounds(bounds.min, bounds.max),
    errorBoundMeters: error,
    errorCertified: true,
    treeIndices: Object.freeze(leaves.map(l => l.treeIndex)),
    highRanges: Object.freeze(highRanges.map(r => Object.freeze(r))),
    simplifiedRanges: Object.freeze(simplifiedRanges.map(r => Object.freeze(r))),
    children: Object.freeze([left, right]),
  });
}

/** Deterministic spatial median tree over authored forest trees. */
export function buildForestLodHierarchy({ trees, mesh, grassRange, maxLeafTrees = 8 } = {}) {
  if (!Array.isArray(trees) || trees.length < 1 || trees.length > MAX_TREES)
    throw RangeError('Bounded forest tree list required');
  if (!Number.isSafeInteger(maxLeafTrees) || maxLeafTrees < 1 || maxLeafTrees > MAX_LEAF_TREES)
    throw RangeError('Bounded forest LOD leaf size required');
  const positions = mesh?.positions, indices = mesh?.indices;
  if (!(positions instanceof Float32Array) || shared(positions) || positions.length % 3
    || !(indices instanceof Uint32Array) || shared(indices) || indices.length % 3)
    throw RangeError('Finite F32 forest mesh required');
  if (grassRange !== undefined) {
    if (!Number.isSafeInteger(grassRange?.start) || !Number.isSafeInteger(grassRange?.count)
      || grassRange.start < 0 || grassRange.count < 0 || grassRange.start + grassRange.count > indices.length)
      throw RangeError('Forest grass range must stay inside the canonical mesh');
  }
  let end = 0;
  for (const tree of trees) {
    if (tree.indexStart < end) throw RangeError('Forest trees must be ordered by high index runs');
    end = tree.indexStart + tree.indexCount;
  }
  if (grassRange && end > grassRange.start) throw RangeError('Tree high ranges must precede grass');
  const leaves = leafRecords(trees, positions, indices);
  const root = buildNode(leaves, 0, 0, maxLeafTrees);
  let nodes = 0;
  (function count(node) {
    nodes++;
    if (nodes > MAX_NODES) throw RangeError('Forest LOD node budget exceeded');
    node.children?.forEach(count);
  })(root);
  return Object.freeze({
    version: 'forest-hierarchical-lod-v1',
    enabledDefault: FOREST_LOD_ENABLED_DEFAULT,
    openStages: FOREST_LOD_OPEN_STAGES,
    treeCount: trees.length,
    nodeCount: nodes,
    grassRange: grassRange ? Object.freeze({ start: grassRange.start, count: grassRange.count }) : null,
    root,
  });
}

const PROJ_NUMERIC_RANGE = Object.freeze({
  pixelErrorUpper: null, reason: 'numeric-range', eligibleSimplified: false,
});
const PROJ_NEAR_PLANE = Object.freeze({
  pixelErrorUpper: null, reason: 'near-plane-or-inside', eligibleSimplified: false,
});

/**
 * Shared eye-frame terms for one node AABB + model. Selector hot path reuses this
 * across simplified/voxel/aggregate errorBoundMeters (same bounds/model/view).
 * viewProjection is intentionally unused in the metric (caller identity only).
 */
function captureForestLodProjectionFrame(bounds, model, width, height) {
  const min = bounds.min;
  const max = bounds.max;
  const cx = (min[0] + max[0]) * .5;
  const cy = (min[1] + max[1]) * .5;
  const cz = (min[2] + max[2]) * .5;
  const radius = Math.hypot(
    (max[0] - min[0]) * .5,
    (max[1] - min[1]) * .5,
    (max[2] - min[2]) * .5,
  );
  // Column-major model * [cx, cy, cz, 1] — matches prior per-call world transform.
  const wx = model[0] * cx + model[4] * cy + model[8] * cz + model[12];
  const wy = model[1] * cx + model[5] * cy + model[9] * cz + model[13];
  const wz = model[2] * cx + model[6] * cy + model[10] * cz + model[14];
  if (![wx, wy, wz, radius].every(Number.isFinite)) return null;
  const distance = Math.hypot(wx, wy, wz);
  return {
    radius,
    distance,
    pixelFactor: nextUp(Math.max(width, height) / 2),
    transverse: nextUp(radius),
  };
}

function projectForestLodErrorFromFrame(frame, errorBoundMeters, nearMeters) {
  if (!frame) return PROJ_NUMERIC_RANGE;
  const { radius, distance, pixelFactor, transverse } = frame;
  const depth = nextDown(distance - radius - errorBoundMeters);
  if (!(depth > nearMeters) || !(distance > nearMeters)) return PROJ_NEAR_PLANE;
  const ratio = errorBoundMeters === 0 ? 0 : nextUp(errorBoundMeters / depth);
  const perspective = nextUp(1 + nextUp(transverse / distance));
  const upper = errorBoundMeters === 0 ? 0 : nextUp(nextUp(pixelFactor * ratio) * perspective);
  if (!Number.isFinite(upper)) return PROJ_NUMERIC_RANGE;
  return { pixelErrorUpper: upper, reason: 'projected', eligibleSimplified: true };
}

/** Conservative projected geometric-error upper bound in pixels. Metres in, pixels out. */
export function projectForestLodError({
  bounds, errorBoundMeters, model, viewProjection, width, height, nearMeters = .1,
} = {}) {
  if (!bounds || !vector(bounds.min) || !vector(bounds.max) || bounds.min.some((v, i) => v > bounds.max[i]))
    throw RangeError('Finite LOD bounds required');
  if (!Number.isFinite(errorBoundMeters) || errorBoundMeters < 0)
    throw RangeError('Certified nonnegative metre error required');
  if (![model, viewProjection].every(m => m instanceof Float32Array && !shared(m) && m.length === 16 && m.every(Number.isFinite)))
    throw RangeError('Finite F32 column-major model and viewProjection required');
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 32768)
    || !Number.isFinite(nearMeters) || nearMeters <= 0)
    throw RangeError('Finite projection dimensions required');
  // viewProjection is admitted for caller identity with the rigid draw path; the
  // metric itself uses eye-relative metres after the same F64-subtracted model.
  if (!viewProjection.every(Number.isFinite)) return PROJ_NUMERIC_RANGE;
  const frame = captureForestLodProjectionFrame(bounds, model, width, height);
  return projectForestLodErrorFromFrame(frame, errorBoundMeters, nearMeters);
}

function pushRanges(target, ranges, representation, nodeId) {
  for (const range of ranges) target.push({
    firstIndex: range.firstIndex,
    indexCount: range.indexCount,
    representation,
    nodeId,
  });
}

function chooseLodLevel(prior, simplifiedProj, voxelProj, aggregateProj, enter, exit) {
  const aggregateOk = aggregateProj?.eligibleSimplified && Number.isFinite(aggregateProj.pixelErrorUpper);
  const voxelOk = voxelProj?.eligibleSimplified && Number.isFinite(voxelProj.pixelErrorUpper);
  const simplifiedOk = simplifiedProj?.eligibleSimplified && Number.isFinite(simplifiedProj.pixelErrorUpper);
  // Coarsest eligible tier first; hysteresis uses exit while already on that tier.
  if (prior === 'aggregate' && aggregateOk && aggregateProj.pixelErrorUpper <= exit) return 'aggregate';
  if (aggregateOk && aggregateProj.pixelErrorUpper <= enter) return 'aggregate';
  if (prior === 'voxel' && voxelOk && voxelProj.pixelErrorUpper <= exit) return 'voxel';
  if (voxelOk && voxelProj.pixelErrorUpper <= enter) return 'voxel';
  if (prior === 'simplified' && simplifiedOk && simplifiedProj.pixelErrorUpper <= exit) return 'simplified';
  if (simplifiedOk && simplifiedProj.pixelErrorUpper <= enter) return 'simplified';
  return 'high';
}

function isSatCertifiedVoxel(brick) {
  return brick?.errorCertified === true && Array.isArray(brick.ranges) && brick.ranges.length > 0
    && Number.isFinite(brick.errorBoundMeters) && brick.errorBoundMeters >= 0
    && brick.occupancy === FOREST_LOD_VOXEL_OCCUPANCY
    && brick.errorBoundMethod === FOREST_LOD_VOXEL_ERROR_METHOD;
}

/** True when a descendant carries a selectable SAT voxel that simplified would hide. */
function hasEligibleCertifiedVoxelDescendant(node, bricks) {
  if (!bricks || !node.children?.length) return false;
  for (const child of node.children) {
    if (isSatCertifiedVoxel(bricks.get(child.id))) return true;
    if (hasEligibleCertifiedVoxelDescendant(child, bricks)) return true;
  }
  return false;
}

function isAggregateCertified(aggregate) {
  return aggregate?.errorCertified === true && Array.isArray(aggregate.ranges)
    && aggregate.ranges.length > 0 && Number.isFinite(aggregate.errorBoundMeters) && aggregate.errorBoundMeters >= 0;
}

function resolveNodeLevel(node, {
  bricks, aggregates, previousLevels, model, viewProjection, width, height, nearMeters, enter, exit,
}, preparedNode = null) {
  const brick = bricks?.get(node.id);
  const aggregate = aggregates?.get(node.id);
  const voxelCertified = preparedNode ? preparedNode.voxelCertified : isSatCertifiedVoxel(brick);
  const aggregateCertified = preparedNode ? preparedNode.aggregateCertified : isAggregateCertified(aggregate);
  // One AABB/model capture; up to three errorBoundMeters share distance/radius/pixel terms.
  // Matrices already validated by parseSelectOptions; skip per-tier public re-validation.
  const frame = captureForestLodProjectionFrame(node.bounds, model, width, height);
  const simplifiedProj = Number.isFinite(node.errorBoundMeters) && node.errorBoundMeters >= 0
    ? projectForestLodErrorFromFrame(frame, node.errorBoundMeters, nearMeters)
    : null;
  const voxelProj = voxelCertified
    ? projectForestLodErrorFromFrame(frame, brick.errorBoundMeters, nearMeters)
    : null;
  const aggregateProj = aggregateCertified
    ? projectForestLodErrorFromFrame(frame, aggregate.errorBoundMeters, nearMeters)
    : null;
  void viewProjection; // admitted with projectForestLodError for rigid-draw caller identity
  const prior = previousLevels.get(node.id) ?? 'high';
  return chooseLodLevel(prior, simplifiedProj, voxelProj, aggregateProj, enter, exit);
}

function tierRangesForNode(node, level, bricks, aggregates) {
  if (level === 'aggregate') return aggregates.get(node.id).ranges;
  if (level === 'voxel') return bricks.get(node.id).ranges;
  if (level === 'simplified') return node.simplifiedRanges;
  return node.highRanges;
}

function cloneMergedRanges(ranges) {
  return ranges.map(r => ({ firstIndex: r.firstIndex, indexCount: r.indexCount }));
}

/** Merge selected draw records into per-tier index runs without spanning gaps. */
function mergeSelectedTiers(selected) {
  const high = mergeIndexRuns(selected.filter(r => r.representation === 'high' || r.representation === 'grass')
    .map(r => ({ firstIndex: r.firstIndex, indexCount: r.indexCount })));
  const simplified = mergeIndexRuns(selected.filter(r => r.representation === 'simplified')
    .map(r => ({ firstIndex: r.firstIndex, indexCount: r.indexCount })));
  const voxel = mergeIndexRuns(selected.filter(r => r.representation === 'voxel')
    .map(r => ({ firstIndex: r.firstIndex, indexCount: r.indexCount })));
  const aggregate = mergeIndexRuns(selected.filter(r => r.representation === 'aggregate')
    .map(r => ({ firstIndex: r.firstIndex, indexCount: r.indexCount })));
  return { high, simplified, voxel, aggregate };
}

/** Bucket-then-merge avoids four filter passes over the selected list. */
function mergeTierBuckets(highBucket, simplifiedBucket, voxelBucket, aggregateBucket) {
  return {
    high: mergeIndexRuns(highBucket),
    simplified: mergeIndexRuns(simplifiedBucket),
    voxel: mergeIndexRuns(voxelBucket),
    aggregate: mergeIndexRuns(aggregateBucket),
  };
}

function appendGrass(selected, hierarchy, includeGrass) {
  if (includeGrass && hierarchy.grassRange && hierarchy.grassRange.count > 0) {
    selected.push({
      firstIndex: hierarchy.grassRange.start,
      indexCount: hierarchy.grassRange.count,
      representation: 'grass',
      nodeId: -1,
    });
  }
}

function appendGrassBucket(highBucket, hierarchy, includeGrass) {
  if (includeGrass && hierarchy.grassRange && hierarchy.grassRange.count > 0) {
    highBucket.push({
      firstIndex: hierarchy.grassRange.start,
      indexCount: hierarchy.grassRange.count,
    });
  }
}

function fitsRangeBudget(high, simplified, voxel, aggregate, maxRanges) {
  return high.length + simplified.length + voxel.length + aggregate.length <= maxRanges;
}

function publishSelection({
  hierarchy, levels, coveredCount, high, simplified, voxel, aggregate, maxRanges, usedFallback,
}) {
  if (!fitsRangeBudget(high, simplified, voxel, aggregate, maxRanges))
    throw RangeError('Forest LOD selected range budget exceeded');
  return Object.freeze({
    highRanges: Object.freeze(high.map(r => Object.freeze(r))),
    simplifiedRanges: Object.freeze(simplified.map(r => Object.freeze(r))),
    voxelRanges: Object.freeze(voxel.map(r => Object.freeze(r))),
    aggregateRanges: Object.freeze(aggregate.map(r => Object.freeze(r))),
    levels,
    stats: Object.freeze({
      trees: hierarchy.treeCount,
      covered: coveredCount,
      highRuns: high.length,
      simplifiedRuns: simplified.length,
      voxelRuns: voxel.length,
      aggregateRuns: aggregate.length,
      totalRuns: high.length + simplified.length + voxel.length + aggregate.length,
      maxRanges,
      rangeBudgetFallback: usedFallback,
      simplifiedNodes: [...levels.values()].filter(v => v === 'simplified').length,
      voxelNodes: [...levels.values()].filter(v => v === 'voxel').length,
      aggregateNodes: [...levels.values()].filter(v => v === 'aggregate').length,
    }),
  });
}

function materializeRootOverflowTier(hierarchy, level, bricks, aggregates, includeGrass) {
  const root = hierarchy.root;
  const highBucket = [];
  const simplifiedBucket = [];
  const voxelBucket = [];
  const aggregateBucket = [];
  const ranges = tierRangesForNode(root, level, bricks, aggregates);
  const bucket = level === 'aggregate' ? aggregateBucket
    : level === 'voxel' ? voxelBucket
      : level === 'simplified' ? simplifiedBucket
        : highBucket;
  for (const range of ranges) {
    bucket.push({ firstIndex: range.firstIndex, indexCount: range.indexCount });
  }
  appendGrassBucket(highBucket, hierarchy, includeGrass);
  return mergeTierBuckets(highBucket, simplifiedBucket, voxelBucket, aggregateBucket);
}

/**
 * Capture one geometry generation. Only selector metadata is copied, never
 * vertex/index buffers. Re-prepare after atlas or hierarchy replacement.
 */
export function prepareForestLodGeometryCertificate(hierarchy, {
  voxelBricks = null,
  aggregateProxies = null,
} = {}) {
  if (!hierarchy?.root || hierarchy.version !== 'forest-hierarchical-lod-v1')
    throw TypeError('forest-hierarchical-lod-v1 hierarchy required');
  if (!Number.isSafeInteger(hierarchy.treeCount) || hierarchy.treeCount < 1)
    throw RangeError('Finite forest hierarchy treeCount required');
  const sourceHierarchy = hierarchy;
  const sourceBricks = voxelBricks instanceof Map ? voxelBricks : null;
  const sourceAggregates = aggregateProxies instanceof Map ? aggregateProxies : null;
  function snapshotAtlas(source, certified) {
    if (!source) return null;
    const atlas = new Map();
    for (const [id, entry] of source) {
      if (!certified(entry)) continue;
      atlas.set(id, {
        errorCertified: true, errorBoundMeters: entry.errorBoundMeters,
        occupancy: entry.occupancy, errorBoundMethod: entry.errorBoundMethod,
        ranges: cloneMergedRanges(entry.ranges),
      });
    }
    return atlas;
  }
  const bricks = snapshotAtlas(sourceBricks, isSatCertifiedVoxel);
  const aggregates = snapshotAtlas(sourceAggregates, isAggregateCertified);
  hierarchy = structuredClone(hierarchy);
  const nodes = new Map();
  const covered = new Set();

  function visit(node) {
    if (!node || !Number.isSafeInteger(node.id))
      throw TypeError('Forest LOD prepared certificate requires finite node ids');
    if (nodes.has(node.id)) throw Error('Forest LOD prepared certificate duplicate node id');
    const treeIndices = node.treeIndices;
    if (!Array.isArray(treeIndices) || treeIndices.length < 1)
      throw RangeError('Forest LOD node treeIndices required');
    for (const treeIndex of treeIndices) {
      if (!Number.isSafeInteger(treeIndex) || treeIndex < 0 || treeIndex >= hierarchy.treeCount)
        throw RangeError('Forest LOD tree index out of hierarchy range');
    }
    const voxelCertified = isSatCertifiedVoxel(bricks?.get(node.id));
    const aggregateCertified = isAggregateCertified(aggregates?.get(node.id));
    let eligibleVoxelDescendant = false;
    const isLeaf = node.kind === 'leaf' || !node.children?.length;
    if (!isLeaf) {
      const childUnion = new Set();
      for (const child of node.children) {
        const childMeta = visit(child);
        if (childMeta.voxelCertified || childMeta.hasEligibleCertifiedVoxelDescendant)
          eligibleVoxelDescendant = true;
        for (const treeIndex of child.treeIndices) childUnion.add(treeIndex);
      }
      if (childUnion.size !== treeIndices.length)
        throw Error('Forest LOD prepared certificate parent/child coverage mismatch');
      for (const treeIndex of treeIndices) {
        if (!childUnion.has(treeIndex))
          throw Error('Forest LOD prepared certificate parent/child coverage mismatch');
      }
    } else {
      for (const treeIndex of treeIndices) {
        if (covered.has(treeIndex)) throw Error('Forest LOD coverage overlap');
        covered.add(treeIndex);
      }
    }
    const meta = Object.freeze({
      id: node.id,
      treeCount: treeIndices.length,
      voxelCertified,
      aggregateCertified,
      hasEligibleCertifiedVoxelDescendant: eligibleVoxelDescendant,
    });
    nodes.set(node.id, meta);
    return meta;
  }

  visit(hierarchy.root);
  if (covered.size !== hierarchy.treeCount)
    throw Error('Forest LOD coverage incomplete');

  const rootOverflow = Object.freeze({
    withGrass: Object.freeze({
      high: Object.freeze(materializeRootOverflowTier(hierarchy, 'high', bricks, aggregates, true)),
      simplified: Object.freeze(materializeRootOverflowTier(hierarchy, 'simplified', bricks, aggregates, true)),
      voxel: bricks && isSatCertifiedVoxel(bricks.get(hierarchy.root.id))
        ? Object.freeze(materializeRootOverflowTier(hierarchy, 'voxel', bricks, aggregates, true))
        : null,
      aggregate: aggregates && isAggregateCertified(aggregates.get(hierarchy.root.id))
        ? Object.freeze(materializeRootOverflowTier(hierarchy, 'aggregate', bricks, aggregates, true))
        : null,
    }),
    withoutGrass: Object.freeze({
      high: Object.freeze(materializeRootOverflowTier(hierarchy, 'high', bricks, aggregates, false)),
      simplified: Object.freeze(materializeRootOverflowTier(hierarchy, 'simplified', bricks, aggregates, false)),
      voxel: bricks && isSatCertifiedVoxel(bricks.get(hierarchy.root.id))
        ? Object.freeze(materializeRootOverflowTier(hierarchy, 'voxel', bricks, aggregates, false))
        : null,
      aggregate: aggregates && isAggregateCertified(aggregates.get(hierarchy.root.id))
        ? Object.freeze(materializeRootOverflowTier(hierarchy, 'aggregate', bricks, aggregates, false))
        : null,
    }),
  });

  const certificate = Object.freeze({version: FOREST_LOD_PREPARED_VERSION});
  preparedGeometry.set(certificate, {
    sourceHierarchy, sourceBricks, sourceAggregates,
    hierarchy,
    voxelBricks: bricks,
    aggregateProxies: aggregates,
    treeCount: hierarchy.treeCount,
    nodes,
    rootOverflow,
  });
  return certificate;
}

export function isForestLodPreparedCertificate(prepared, hierarchy, {
  voxelBricks = null,
  aggregateProxies = null,
} = {}) {
  const snapshot = preparedGeometry.get(prepared);
  if (!snapshot || snapshot.sourceHierarchy !== hierarchy) return false;
  const bricks = voxelBricks instanceof Map ? voxelBricks : null;
  const aggregates = aggregateProxies instanceof Map ? aggregateProxies : null;
  return snapshot.sourceBricks === bricks && snapshot.sourceAggregates === aggregates;
}

/**
 * One-shot overflow fallback: publish a single root terminal using prebuilt node
 * ranges. Angular-acceptable certified coarse LOD when it fits the command budget;
 * otherwise canonical high. No parent walk and no iterative rematerialization.
 */
function publishRootOverflowFallback({
  hierarchy, bricks, aggregates, resolveOpts, includeGrass, maxRanges, prepared = null,
}) {
  const root = hierarchy.root;
  const preparedRoot = prepared?.nodes.get(root.id) ?? null;
  const angular = resolveNodeLevel(root, resolveOpts, preparedRoot);
  const candidates = angular === 'high' ? ['high'] : [angular, 'high'];
  const overflowTable = prepared
    ? (includeGrass ? prepared.rootOverflow.withGrass : prepared.rootOverflow.withoutGrass)
    : null;
  for (const level of candidates) {
    let high, simplified, voxel, aggregate;
    if (overflowTable) {
      const baked = overflowTable[level];
      if (!baked) continue;
      high = cloneMergedRanges(baked.high);
      simplified = cloneMergedRanges(baked.simplified);
      voxel = cloneMergedRanges(baked.voxel);
      aggregate = cloneMergedRanges(baked.aggregate);
    } else {
      const selected = [];
      const representation = level === 'high' ? 'high' : level;
      pushRanges(selected, tierRangesForNode(root, level, bricks, aggregates), representation, root.id);
      appendGrass(selected, hierarchy, includeGrass);
      ({ high, simplified, voxel, aggregate } = mergeSelectedTiers(selected));
    }
    if (!fitsRangeBudget(high, simplified, voxel, aggregate, maxRanges)) continue;
    const levels = new Map([[root.id, level]]);
    const coveredCount = prepared
      ? prepared.treeCount
      : root.treeIndices.length;
    if (coveredCount !== hierarchy.treeCount)
      throw Error('Forest LOD coverage incomplete');
    return publishSelection({
      hierarchy, levels, coveredCount, high, simplified, voxel, aggregate, maxRanges, usedFallback: true,
    });
  }
  throw RangeError('Forest LOD selected range budget exceeded');
}

function parseSelectOptions(hierarchy, options) {
  if (!hierarchy?.root || hierarchy.version !== 'forest-hierarchical-lod-v1')
    throw TypeError('forest-hierarchical-lod-v1 hierarchy required');
  const {
    model, viewProjection, width, height, maxPixelError = 1,
    enterPixels, exitPixels, previous = null, nearMeters = .1, includeGrass = true,
    voxelBricks = null, aggregateProxies = null,
    maxRanges = FOREST_LOD_MAX_RANGES,
  } = options;
  if (![model, viewProjection].every(m => m instanceof Float32Array && m.length === 16 && m.every(Number.isFinite)))
    throw RangeError('Finite F32 matrices required');
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 32768)
    || !Number.isFinite(maxPixelError) || maxPixelError <= 0)
    throw RangeError('Finite view and positive pixel budget required');
  if (!Number.isSafeInteger(maxRanges) || maxRanges < 1 || maxRanges > MAX_RANGES)
    throw RangeError('Bounded forest LOD range command budget required');
  const enter = enterPixels ?? maxPixelError * .75;
  const exit = exitPixels ?? maxPixelError * 1.25;
  if (!(enter > 0) || !(exit >= enter) || !Number.isFinite(enter) || !Number.isFinite(exit))
    throw RangeError('Stable hysteresis enter<=exit pixel band required');
  const bricks = voxelBricks instanceof Map ? voxelBricks : null;
  const aggregates = aggregateProxies instanceof Map ? aggregateProxies : null;
  const previousLevels = previous?.levels instanceof Map ? previous.levels : new Map();
  return {
    model, viewProjection, width, height, nearMeters, includeGrass, maxRanges,
    bricks, aggregates, previousLevels, enter, exit,
  };
}

/** Defensive reference path: rebuilds coverage Set and rescans voxel descendants. */
function selectForestLodRangesUntrusted(hierarchy, parsed) {
  const {
    model, viewProjection, width, height, nearMeters, includeGrass, maxRanges,
    bricks, aggregates, previousLevels, enter, exit,
  } = parsed;
  const resolveOpts = {
    bricks, aggregates, previousLevels, model, viewProjection, width, height, nearMeters, enter, exit,
  };
  const levels = new Map();
  const selected = [];
  const covered = new Set();

  function coverTrees(node) {
    for (const treeIndex of node.treeIndices) {
      if (covered.has(treeIndex)) throw Error('Forest LOD coverage overlap');
      covered.add(treeIndex);
    }
  }

  function decide(node) {
    let level = resolveNodeLevel(node, resolveOpts);
    if (level === 'simplified' && bricks && !isSatCertifiedVoxel(bricks.get(node.id))
      && hasEligibleCertifiedVoxelDescendant(node, bricks))
      level = 'high';
    levels.set(node.id, level);
    if (level === 'aggregate') {
      pushRanges(selected, aggregates.get(node.id).ranges, 'aggregate', node.id);
      coverTrees(node);
      return;
    }
    if (level === 'voxel') {
      pushRanges(selected, bricks.get(node.id).ranges, 'voxel', node.id);
      coverTrees(node);
      return;
    }
    if (level === 'simplified') {
      pushRanges(selected, node.simplifiedRanges, 'simplified', node.id);
      coverTrees(node);
      return;
    }
    if (node.kind === 'leaf' || !node.children) {
      pushRanges(selected, node.highRanges, 'high', node.id);
      coverTrees(node);
      return;
    }
    for (const child of node.children) decide(child);
  }

  decide(hierarchy.root);
  if (covered.size !== hierarchy.treeCount)
    throw Error('Forest LOD coverage incomplete');

  appendGrass(selected, hierarchy, includeGrass);
  const { high, simplified, voxel, aggregate } = mergeSelectedTiers(selected);
  if (fitsRangeBudget(high, simplified, voxel, aggregate, maxRanges)) {
    return publishSelection({
      hierarchy, levels, coveredCount: covered.size, high, simplified, voxel, aggregate, maxRanges, usedFallback: false,
    });
  }

  return publishRootOverflowFallback({
    hierarchy, bricks, aggregates, resolveOpts, includeGrass, maxRanges,
  });
}

/**
 * Prepared hot path: coverage counts from the certificate, O(1) eligible-voxel
 * flags, bucketed merges, and pre-materialized root overflow tiers. Atlas Map
 * identity must match the certificate; camera/view never key the certificate.
 */
function selectForestLodRangesPrepared(prepared, parsed) {
  const hierarchy = prepared.hierarchy;
  const {
    model, viewProjection, width, height, nearMeters, includeGrass, maxRanges,
    previousLevels, enter, exit,
  } = parsed;
  const {voxelBricks: bricks, aggregateProxies: aggregates} = prepared;
  const resolveOpts = {
    bricks, aggregates, previousLevels, model, viewProjection, width, height, nearMeters, enter, exit,
  };
  const levels = new Map();
  const highBucket = [];
  const simplifiedBucket = [];
  const voxelBucket = [];
  const aggregateBucket = [];
  let coveredCount = 0;

  function pushTier(ranges, level) {
    const bucket = level === 'aggregate' ? aggregateBucket
      : level === 'voxel' ? voxelBucket
        : level === 'simplified' ? simplifiedBucket
          : highBucket;
    for (const range of ranges) {
      bucket.push({ firstIndex: range.firstIndex, indexCount: range.indexCount });
    }
  }

  function decide(node) {
    const meta = prepared.nodes.get(node.id);
    if (!meta) throw Error('Forest LOD prepared certificate missing node');
    let level = resolveNodeLevel(node, resolveOpts, meta);
    if (level === 'simplified' && !meta.voxelCertified && meta.hasEligibleCertifiedVoxelDescendant)
      level = 'high';
    levels.set(node.id, level);
    if (level === 'aggregate') {
      pushTier(aggregates.get(node.id).ranges, 'aggregate');
      coveredCount += meta.treeCount;
      return;
    }
    if (level === 'voxel') {
      pushTier(bricks.get(node.id).ranges, 'voxel');
      coveredCount += meta.treeCount;
      return;
    }
    if (level === 'simplified') {
      pushTier(node.simplifiedRanges, 'simplified');
      coveredCount += meta.treeCount;
      return;
    }
    if (node.kind === 'leaf' || !node.children) {
      pushTier(node.highRanges, 'high');
      coveredCount += meta.treeCount;
      return;
    }
    for (const child of node.children) decide(child);
  }

  decide(hierarchy.root);
  if (coveredCount !== hierarchy.treeCount)
    throw Error('Forest LOD coverage incomplete');

  appendGrassBucket(highBucket, hierarchy, includeGrass);
  const { high, simplified, voxel, aggregate } = mergeTierBuckets(
    highBucket, simplifiedBucket, voxelBucket, aggregateBucket,
  );
  if (fitsRangeBudget(high, simplified, voxel, aggregate, maxRanges)) {
    return publishSelection({
      hierarchy, levels, coveredCount, high, simplified, voxel, aggregate, maxRanges, usedFallback: false,
    });
  }

  return publishRootOverflowFallback({
    hierarchy, bricks, aggregates, resolveOpts, includeGrass, maxRanges, prepared,
  });
}

/**
 * Select high / simplified / voxel / aggregate representations with join/split and hysteresis.
 * Tiers are mutually exclusive per tree; missing or uncertified aggregate/voxel fail closed
 * to the next finer tier. Aggregate selection stops child traversal (no per-tree draw).
 * On merged run overflow, one non-iterative root fallback publishes angular-acceptable
 * certified root LOD if it fits, else canonical high with exact tree+grass coverage.
 *
 * `selectorPath`:
 * - `'reference'` — always untrusted defensive path
 * - `'prepared'` — require a matching prepared certificate
 * - `'auto'` (default) — use prepared when atlas/hierarchy identity matches
 */
export function selectForestLodRanges(hierarchy, options = {}) {
  const parsed = parseSelectOptions(hierarchy, options);
  const selectorPath = options.selectorPath ?? 'auto';
  const prepared = options.prepared ?? null;
  if (selectorPath === 'reference') {
    return selectForestLodRangesUntrusted(hierarchy, parsed);
  }
  const usable = isForestLodPreparedCertificate(prepared, hierarchy, {
    voxelBricks: parsed.bricks,
    aggregateProxies: parsed.aggregates,
  });
  if (selectorPath === 'prepared') {
    if (!usable) throw TypeError('Matching forest-lod-prepared-geometry-v1 certificate required');
    return selectForestLodRangesPrepared(preparedGeometry.get(prepared), parsed);
  }
  if (usable) return selectForestLodRangesPrepared(preparedGeometry.get(prepared), parsed);
  return selectForestLodRangesUntrusted(hierarchy, parsed);
}

/** Explicit non-policy: shadow preparation keeps the original full caster mesh. */
export function forestLodShadowMeshes(originalMeshes) {
  if (!Array.isArray(originalMeshes) || originalMeshes.length < 1)
    throw TypeError('Original forest caster mesh list required');
  return originalMeshes.slice();
}

export function isForestLodEnabled(options) {
  return options?.enabled === true;
}
