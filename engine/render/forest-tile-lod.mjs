/** Opt-in platform-neutral multi-tile forest command planner.
 * Shares one immutable authored mesh / hierarchy / atlas across translated tile
 * copies. Allocates a single FOREST_LOD_HOST_MAX_RANGES (32) indexed-range budget
 * for the whole mono view. Per-tile F64 anchors become camera-relative F32 models;
 * hysteresis history is per tile. Optional conservative frustum admission (mesh-
 * cluster projection contract) runs before per-tile selection; default remains
 * all-admitted. No browser/RHI wiring, atlas copy per tile, iterative reselect
 * loop, silent tile omission, or budget raise.
 */

import {
  FOREST_LOD_HOST_MAX_RANGES,
  buildForestLodHierarchy,
  prepareForestLodGeometryCertificate,
  selectForestLodRanges,
} from './forest-lod.mjs';
import { selectMeshClusterRanges } from './mesh-clusters.mjs';

export const FOREST_TILE_LOD_ENABLED_DEFAULT = false;
export const FOREST_TILE_LOD_HOST_MAX_RANGES = FOREST_LOD_HOST_MAX_RANGES;
/** Hard input bound: 4×4 translated copies of one authored tile. */
export const FOREST_TILE_LOD_MAX_TILES = 16;
/** Opt-in conservative view admission before LOD selection; default all-admitted. */
export const FOREST_TILE_VIEW_ADMISSION_DEFAULT = false;
export const FOREST_TILE_SHARED_VERSION = 'forest-tile-shared-geometry-v1';
export const FOREST_TILE_PLAN_VERSION = 'forest-tile-global-range-plan-v1';
/** Default adaptive projected-error selection (existing loopback 16-tile QA). */
export const FOREST_TILE_COMMAND_PLAN_ADAPTIVE = 'adaptive';
/** Authored per-leaf high indices + grass only; no root overflow / coarse tiers. */
export const FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL = 'authored-full';

export function resolveForestTileCommandPlan(planParam) {
  if (planParam == null || planParam === '' || planParam === 'adaptive')
    return FOREST_TILE_COMMAND_PLAN_ADAPTIVE;
  if (planParam === 'full') return FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL;
  return null;
}

const sharedBuffer = a => Object.prototype.toString.call(a?.buffer) === '[object SharedArrayBuffer]';
const vector3 = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);

function freezeAnchor(east, north, up = 0) {
  if (![east, north, up].every(Number.isFinite))
    throw RangeError('Finite F64 forest tile anchor required');
  return Object.freeze({ east, north, up });
}

function freezeBounds(min, max) {
  return Object.freeze({
    min: Object.freeze(min.slice()),
    max: Object.freeze(max.slice()),
  });
}

function unionBounds(a, b) {
  return {
    min: a.min.map((v, i) => Math.min(v, b.min[i])),
    max: a.max.map((v, i) => Math.max(v, b.max[i])),
  };
}

function boundsFromPositions(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      min[a] = Math.min(min[a], v);
      max[a] = Math.max(max[a], v);
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite))
    throw RangeError('Finite forest tile mesh bounds required');
  return freezeBounds(min, max);
}

function boundsFromIndexedRange(positions, indices, start, count) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count) || count <= 0) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const end = start + count;
  for (let i = start; i < end; i++) {
    const base = indices[i] * 3;
    for (let a = 0; a < 3; a++) {
      const v = positions[base + a];
      min[a] = Math.min(min[a], v);
      max[a] = Math.max(max[a], v);
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return null;
  return freezeBounds(min, max);
}

/**
 * Full authored-tile local AABB: hierarchy root plus every emitted mesh vertex
 * (trees / grass / ground geometry present in the shared mesh).
 */
export function forestTileSharedGeometryBounds(shared) {
  if (!shared || shared.version !== FOREST_TILE_SHARED_VERSION)
    throw TypeError('forest-tile-shared-geometry-v1 shared geometry required');
  if (Object.hasOwn(shared, 'localBounds')) return shared.localBounds;
  const positions = shared.mesh?.positions;
  const indices = shared.mesh?.indices;
  if (!(positions instanceof Float32Array) || sharedBuffer(positions) || positions.length % 3
    || !(indices instanceof Uint32Array) || sharedBuffer(indices))
    throw RangeError('Finite F32 forest tile mesh required for admission bounds');
  let bounds = shared.mesh?.bounds
    && vector3(shared.mesh.bounds.min) && vector3(shared.mesh.bounds.max)
    && !shared.mesh.bounds.min.some((v, i) => v > shared.mesh.bounds.max[i])
    ? freezeBounds(shared.mesh.bounds.min, shared.mesh.bounds.max)
    : boundsFromPositions(positions);
  if (shared.hierarchy?.root?.bounds) {
    const u = unionBounds(bounds, shared.hierarchy.root.bounds);
    bounds = freezeBounds(u.min, u.max);
  }
  const grass = shared.grassRange ?? shared.hierarchy?.grassRange;
  if (grass?.count > 0) {
    const grassBounds = boundsFromIndexedRange(positions, indices, grass.start, grass.count);
    if (grassBounds) {
      const u = unionBounds(bounds, grassBounds);
      bounds = freezeBounds(u.min, u.max);
    }
  }
  for (const atlas of [shared.voxelBricks, shared.aggregateProxies]) {
    if (!atlas) continue;
    for (const entry of atlas.values()) {
      if (entry?.errorCertified !== true || !entry.ranges?.length) continue;
      const extent = entry.bounds;
      if (!extent || !vector3(extent.min) || !vector3(extent.max)
        || extent.min.some((v, i) => v > extent.max[i])) return null;
      const u = unionBounds(bounds, extent);
      bounds = freezeBounds(u.min, u.max);
    }
  }
  return bounds;
}

/**
 * Conservative frustum admission using the established mesh-cluster projection
 * contract (corner clip + F32 magnitude slack). Ambiguous / near-plane /
 * precision / nonfinite cases fail open (admit). Returns false only when the
 * full tile AABB is wholly outside every retained plane.
 */
export function admitForestTileByConservativeFrustum({
  bounds,
  model,
  viewProjection,
} = {}) {
  if (!bounds || !vector3(bounds.min) || !vector3(bounds.max)
    || bounds.min.some((v, i) => v > bounds.max[i]))
    return Object.freeze({ admitted: true, reason: 'fail-open-bounds' });
  if (![model, viewProjection].every(m => m instanceof Float32Array && !sharedBuffer(m)
    && m.length === 16 && m.every(Number.isFinite)))
    return Object.freeze({ admitted: true, reason: 'fail-open-matrices' });
  try {
    const ranges = selectMeshClusterRanges([
      Object.freeze({
        firstIndex: 0,
        indexCount: 3,
        bounds: Object.freeze({
          min: Object.freeze(bounds.min.slice()),
          max: Object.freeze(bounds.max.slice()),
        }),
      }),
    ], viewProjection, model);
    if (ranges.length > 0)
      return Object.freeze({ admitted: true, reason: 'visible' });
    return Object.freeze({ admitted: false, reason: 'outside-frustum' });
  } catch {
    return Object.freeze({ admitted: true, reason: 'fail-open-projection' });
  }
}

function mergeRuns(ranges) {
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

function collectAuthoredLeafHighRuns(hierarchy) {
  if (!hierarchy?.root || hierarchy.version !== 'forest-hierarchical-lod-v1')
    throw TypeError('forest-hierarchical-lod-v1 hierarchy required');
  const bucket = [];
  function visit(node) {
    if (node.kind === 'leaf' || !node.children?.length) {
      for (const range of node.highRanges)
        bucket.push({ firstIndex: range.firstIndex, indexCount: range.indexCount });
      return;
    }
    for (const child of node.children) visit(child);
  }
  visit(hierarchy.root);
  return mergeRuns(bucket);
}

/** Indexed runs for one tile under authored full detail (all leaf high + optional grass). */
export function authoredForestTileFullRunCount(hierarchy, { includeGrass = true } = {}) {
  let runs = collectAuthoredLeafHighRuns(hierarchy);
  if (includeGrass && hierarchy.grassRange && hierarchy.grassRange.count > 0) {
    runs = mergeRuns(runs.concat([{
      firstIndex: hierarchy.grassRange.start,
      indexCount: hierarchy.grassRange.count,
    }]));
  }
  return runs.length;
}

/**
 * Per-tile authored full indices only. Fails closed when merged leaf runs exceed maxRanges;
 * never substitutes root coarse tiers or simplified/voxel/aggregate paths.
 */
export function selectForestTileAuthoredFullRanges(hierarchy, {
  includeGrass = true,
  maxRanges = FOREST_TILE_LOD_HOST_MAX_RANGES,
} = {}) {
  if (!Number.isSafeInteger(maxRanges) || maxRanges < 1 || maxRanges > FOREST_TILE_LOD_HOST_MAX_RANGES)
    throw RangeError('Forest tile authored-full uses the host 32 indexed-range budget only');
  let high = collectAuthoredLeafHighRuns(hierarchy);
  if (includeGrass && hierarchy.grassRange && hierarchy.grassRange.count > 0) {
    high = mergeRuns(high.concat([{
      firstIndex: hierarchy.grassRange.start,
      indexCount: hierarchy.grassRange.count,
    }]));
  }
  if (high.length > maxRanges) {
    throw RangeError(
      `Authored full forest tile requires ${high.length} indexed runs; maxRanges=${maxRanges}`,
    );
  }
  const levels = new Map();
  function markLevels(node) {
    if (node.kind === 'leaf' || !node.children?.length) {
      levels.set(node.id, 'high');
      return;
    }
    for (const child of node.children) markLevels(child);
  }
  markLevels(hierarchy.root);
  return Object.freeze({
    highRanges: Object.freeze(high.map(r => Object.freeze({ ...r }))),
    simplifiedRanges: Object.freeze([]),
    voxelRanges: Object.freeze([]),
    aggregateRanges: Object.freeze([]),
    levels,
    stats: Object.freeze({
      geometryPlan: FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
      trees: hierarchy.treeCount,
      covered: hierarchy.treeCount,
      highRuns: high.length,
      simplifiedRuns: 0,
      voxelRuns: 0,
      aggregateRuns: 0,
      totalRuns: high.length,
      maxRanges,
      rangeBudgetFallback: false,
      simplifiedNodes: 0,
      voxelNodes: 0,
      aggregateNodes: 0,
    }),
  });
}

function tagAdaptiveGeometryPlan(selection) {
  return Object.freeze({
    ...selection,
    stats: Object.freeze({
      ...selection.stats,
      geometryPlan: FOREST_TILE_COMMAND_PLAN_ADAPTIVE,
    }),
  });
}

/** Minimum indexed runs for one tile under fail-closed root-high (+grass) coverage. */
export function minimumForestTileRuns(hierarchy, { includeGrass = true } = {}) {
  if (!hierarchy?.root || hierarchy.version !== 'forest-hierarchical-lod-v1')
    throw TypeError('forest-hierarchical-lod-v1 hierarchy required');
  const high = hierarchy.root.highRanges.map(r => ({
    firstIndex: r.firstIndex,
    indexCount: r.indexCount,
  }));
  if (includeGrass && hierarchy.grassRange && hierarchy.grassRange.count > 0) {
    high.push({
      firstIndex: hierarchy.grassRange.start,
      indexCount: hierarchy.grassRange.count,
    });
  }
  const runs = mergeRuns(high).length;
  if (runs < 1) throw RangeError('Forest tile requires at least one indexed run');
  return runs;
}

function meshUploadBytes(mesh) {
  if (!mesh) return 0;
  let bytes = 0;
  for (const key of ['positions', 'normals', 'uvs', 'indices']) {
    const arr = mesh[key];
    if (arr?.byteLength) bytes += arr.byteLength;
  }
  return bytes;
}

/**
 * Build immutable shared geometry for translated copies of one authored tile.
 * Hierarchy and atlas maps are owned once; callers must not mutate mesh/atlas.
 */
export function createForestTileSharedGeometry({
  trees,
  mesh,
  grassRange,
  simplified = null,
  voxelBricks = null,
  aggregateProxies = null,
  maxLeafTrees,
  voxelAtlasBytes = null,
  aggregateAtlasBytes = null,
  commandPlan = FOREST_TILE_COMMAND_PLAN_ADAPTIVE,
} = {}) {
  if (commandPlan !== FOREST_TILE_COMMAND_PLAN_ADAPTIVE
    && commandPlan !== FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL)
    throw RangeError('Forest tile commandPlan must be adaptive|authored-full');
  const hierarchy = buildForestLodHierarchy({ trees, mesh, grassRange, maxLeafTrees });
  const bricks = voxelBricks instanceof Map ? voxelBricks : null;
  const aggregates = aggregateProxies instanceof Map ? aggregateProxies : null;
  // Validate atlas/hierarchy once; selector hot path retains untrusted reference route.
  const prepared = prepareForestLodGeometryCertificate(hierarchy, {
    voxelBricks: bricks,
    aggregateProxies: aggregates,
  });
  const highMeshBytes = meshUploadBytes(mesh);
  const simplifiedBytes = simplified?.indices?.byteLength
    ? simplified.indices.byteLength
      + (mesh.positions?.byteLength ?? 0)
      + (mesh.normals?.byteLength ?? 0)
      + (mesh.uvs?.byteLength ?? 0)
    : 0;
  const voxelBytes = Number.isFinite(voxelAtlasBytes) && voxelAtlasBytes >= 0
    ? voxelAtlasBytes
    : 0;
  const aggregateBytes = Number.isFinite(aggregateAtlasBytes) && aggregateAtlasBytes >= 0
    ? aggregateAtlasBytes
    : 0;
  const provisional = Object.freeze({
    version: FOREST_TILE_SHARED_VERSION,
    hierarchy,
    prepared,
    mesh,
    simplified,
    grassRange: hierarchy.grassRange,
    voxelBricks: bricks,
    aggregateProxies: aggregates,
    treeCount: hierarchy.treeCount,
    nodeCount: hierarchy.nodeCount,
    residentBytes: Object.freeze({
      highMesh: highMeshBytes,
      simplified: simplifiedBytes,
      voxelAtlas: voxelBytes,
      aggregateAtlas: aggregateBytes,
      total: highMeshBytes + simplifiedBytes + voxelBytes + aggregateBytes,
      note: 'Shared once across translated tiles; not multiplied by tileCount',
    }),
  });
  const localBounds = forestTileSharedGeometryBounds(provisional);
  return Object.freeze({ ...provisional, localBounds, commandPlan });
}

/** Square-grid translated placements of the same authored tile (1 / 4 / 16 / …). */
export function createForestTileGridPlacements({
  scale,
  pitchMeters,
  originEast = 0,
  originNorth = 0,
  originUp = 0,
  idPrefix = 'tile',
} = {}) {
  if (!Number.isSafeInteger(scale) || scale < 1)
    throw RangeError('Positive integer forest tile scale required');
  const side = Math.round(Math.sqrt(scale));
  if (side * side !== scale)
    throw RangeError('Forest tile scale must be a square tile count (1, 4, 16, …)');
  if (!Number.isFinite(pitchMeters) || !(pitchMeters > 0))
    throw RangeError('Positive finite forest tile pitch required');
  if (scale > FOREST_TILE_LOD_MAX_TILES)
    throw RangeError('Forest tile placement count exceeds bounded planner input');
  if (![originEast, originNorth, originUp].every(Number.isFinite))
    throw RangeError('Finite F64 forest tile grid origin required');
  const tiles = [];
  for (let tz = 0; tz < side; tz++) {
    for (let tx = 0; tx < side; tx++) {
      const index = tz * side + tx;
      tiles.push(Object.freeze({
        id: `${idPrefix}-${tx}-${tz}`,
        index,
        tx,
        tz,
        anchor: freezeAnchor(
          originEast + tx * pitchMeters,
          originNorth + tz * pitchMeters,
          originUp,
        ),
      }));
    }
  }
  return Object.freeze({
    scale,
    side,
    tileCount: scale,
    pitchMeters,
    tiles: Object.freeze(tiles),
  });
}

/**
 * Camera-relative column-major F32 model from F64 tile anchor − camera origin.
 * Mesh frame: X≈east, Y≈up, Z≈−north (matches forest-scene / scale-gate axes).
 */
export function forestTileCameraRelativeModel(anchor, cameraOrigin) {
  const east = anchor?.east;
  const north = anchor?.north;
  const up = anchor?.up ?? 0;
  const cEast = cameraOrigin?.east;
  const cNorth = cameraOrigin?.north;
  const cUp = cameraOrigin?.up ?? 0;
  if (![east, north, up, cEast, cNorth, cUp].every(Number.isFinite))
    throw RangeError('Finite F64 forest tile camera-relative anchors required');
  const dx = east - cEast;
  const dy = up - cUp;
  const dz = -(north - cNorth);
  if (![dx, dy, dz].every(Number.isFinite))
    throw RangeError('Finite F32 forest tile translation required');
  const model = new Float32Array(16);
  model[0] = 1;
  model[5] = 1;
  model[10] = 1;
  model[15] = 1;
  model[12] = dx;
  model[13] = dy;
  model[14] = dz;
  return model;
}

function tileDistanceSq(anchor, cameraOrigin) {
  const model = forestTileCameraRelativeModel(anchor, cameraOrigin);
  const x = model[12];
  const y = model[13];
  const z = model[14];
  return x * x + y * y + z * z;
}

function previousSelectionForTile(previous, tileId) {
  if (!previous) return null;
  if (previous.historyByTileId instanceof Map) {
    const retained = previous.historyByTileId.get(tileId);
    if (retained) return retained;
  }
  if (previous.byTileId instanceof Map) return previous.byTileId.get(tileId) ?? null;
  if (previous.levels instanceof Map) return previous;
  return null;
}

function cloneHistoryMap(previous) {
  const out = new Map();
  if (previous?.historyByTileId instanceof Map) {
    for (const [id, selection] of previous.historyByTileId) out.set(id, selection);
  } else if (previous?.byTileId instanceof Map) {
    for (const [id, selection] of previous.byTileId) out.set(id, selection);
  }
  return out;
}

function failClosed(reason, message, extra = {}) {
  return Object.freeze({
    ok: false,
    version: FOREST_TILE_PLAN_VERSION,
    reason,
    message,
    commands: Object.freeze([]),
    byTileId: new Map(),
    historyByTileId: extra.historyByTileId instanceof Map
      ? extra.historyByTileId
      : new Map(),
    ...extra,
  });
}

function publishPlan({
  shared,
  maxRanges,
  includeGrass,
  commands,
  cameraOrigin,
  admission,
  historyByTileId,
  commandPlan,
}) {
  const byTileId = new Map();
  let totalRuns = 0;
  let coveredTrees = 0;
  for (const command of commands) {
    byTileId.set(command.tileId, command.selection);
    historyByTileId.set(command.tileId, command.selection);
    totalRuns += command.runs;
    coveredTrees += command.selection.stats.covered;
  }
  if (totalRuns > maxRanges)
    throw RangeError('Forest tile plan exceeded global indexed-range budget');
  if (coveredTrees !== shared.treeCount * commands.length)
    throw Error('Forest tile plan coverage incomplete');
  return Object.freeze({
    ok: true,
    version: FOREST_TILE_PLAN_VERSION,
    sharedVersion: shared.version,
    commandPlan: commandPlan ?? shared.commandPlan ?? FOREST_TILE_COMMAND_PLAN_ADAPTIVE,
    maxRanges,
    includeGrass,
    conservativeViewAdmission: admission.enabled,
    cameraOrigin: freezeAnchor(cameraOrigin.east, cameraOrigin.north, cameraOrigin.up ?? 0),
    commands: Object.freeze(commands.map(c => Object.freeze({
      tileId: c.tileId,
      index: c.index,
      anchor: c.anchor,
      distance: c.distance,
      model: c.model,
      runs: c.runs,
      geometryPlan: c.selection.stats.geometryPlan,
      selection: c.selection,
    }))),
    byTileId,
    historyByTileId,
    stats: Object.freeze({
      tileCount: commands.length,
      placementCount: admission.placementCount,
      admittedTiles: admission.admitted,
      rejectedTiles: admission.rejected,
      sharedTreeCount: shared.treeCount,
      coveredTrees,
      totalRuns,
      maxRanges,
      residentBytes: shared.residentBytes.total,
      sharedResidentBytes: shared.residentBytes,
      admission: Object.freeze({
        enabled: admission.enabled,
        admitted: admission.admitted,
        rejected: admission.rejected,
        rejectedTileIds: Object.freeze(admission.rejectedTileIds.slice()),
        failOpenAdmits: admission.failOpenAdmits,
      }),
    }),
  });
}

/**
 * One-shot global mono-view planner over translated copies of shared geometry.
 * Optional conservative frustum admission (mesh-cluster contract) runs before
 * near→far packing. Budget and coverage apply only to admitted tiles; rejects
 * are counted separately and never silently dropped to hide overflow. Near
 * tiles consume remaining budget first after reserving each farther admitted
 * tile's minimum root-high (+grass) runs. Each admitted tile is selected at
 * most once through selectForestLodRanges. Returns ok:false instead of omitting
 * an admitted tile or raising maxRanges. Default admission OFF = all placements
 * admitted (baseline unchanged).
 */
export function planForestTileLodCommands({
  shared,
  tiles,
  cameraOrigin,
  viewProjection,
  width,
  height,
  maxPixelError = 2,
  enterPixels,
  exitPixels,
  previous = null,
  nearMeters = 0.1,
  includeGrass = true,
  maxRanges = FOREST_TILE_LOD_HOST_MAX_RANGES,
  modelOverride = null,
  conservativeViewAdmission = FOREST_TILE_VIEW_ADMISSION_DEFAULT,
  selectorPath = 'auto',
  commandPlan = null,
} = {}) {
  if (!shared || shared.version !== FOREST_TILE_SHARED_VERSION)
    throw TypeError('forest-tile-shared-geometry-v1 shared geometry required');
  if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > FOREST_TILE_LOD_MAX_TILES)
    throw RangeError('Bounded forest tile placement list required');
  if (!Number.isSafeInteger(maxRanges) || maxRanges < 1 || maxRanges > FOREST_TILE_LOD_HOST_MAX_RANGES)
    throw RangeError('Forest tile planner uses the host 32 indexed-range budget only');
  if (![viewProjection].every(m => m instanceof Float32Array && !sharedBuffer(m)
    && m.length === 16 && m.every(Number.isFinite)))
    throw RangeError('Finite F32 viewProjection required');
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 32768)
    || !Number.isFinite(maxPixelError) || maxPixelError <= 0)
    throw RangeError('Finite view and positive pixel budget required');
  if (![cameraOrigin?.east, cameraOrigin?.north].every(Number.isFinite))
    throw RangeError('Finite F64 camera origin required');
  if (selectorPath !== 'auto' && selectorPath !== 'prepared' && selectorPath !== 'reference')
    throw RangeError('Forest tile selectorPath must be auto|prepared|reference');
  const prepared = shared.prepared ?? null;
  const effectiveCommandPlan = commandPlan ?? shared.commandPlan ?? FOREST_TILE_COMMAND_PLAN_ADAPTIVE;
  if (effectiveCommandPlan !== FOREST_TILE_COMMAND_PLAN_ADAPTIVE
    && effectiveCommandPlan !== FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL)
    throw RangeError('Forest tile commandPlan must be adaptive|authored-full');

  const seen = new Set();
  const minRuns = effectiveCommandPlan === FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL
    ? authoredForestTileFullRunCount(shared.hierarchy, { includeGrass })
    : minimumForestTileRuns(shared.hierarchy, { includeGrass });
  const placements = [];
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const id = tile?.id;
    if (typeof id !== 'string' || id.length < 1 || seen.has(id))
      throw RangeError('Unique forest tile ids required');
    seen.add(id);
    const anchor = tile.anchor
      ? freezeAnchor(tile.anchor.east, tile.anchor.north, tile.anchor.up ?? 0)
      : freezeAnchor(tile.anchorEast, tile.anchorNorth, tile.anchorUp ?? 0);
    const distanceSq = tileDistanceSq(anchor, cameraOrigin);
    const distance = Math.sqrt(distanceSq);
    const model = modelOverride instanceof Float32Array
      ? modelOverride
      : forestTileCameraRelativeModel(anchor, cameraOrigin);
    placements.push({
      tileId: id,
      index: Number.isSafeInteger(tile.index) ? tile.index : i,
      anchor,
      distance,
      distanceSq,
      model,
      previous: previousSelectionForTile(previous, id),
    });
  }

  placements.sort((a, b) => {
    if (a.distanceSq !== b.distanceSq) return a.distanceSq - b.distanceSq;
    if (a.index !== b.index) return a.index - b.index;
    return a.tileId < b.tileId ? -1 : a.tileId > b.tileId ? 1 : 0;
  });

  const historyByTileId = cloneHistoryMap(previous);
  const admissionEnabled = conservativeViewAdmission === true;
  const localBounds = forestTileSharedGeometryBounds(shared);
  const rejectedTileIds = [];
  let failOpenAdmits = 0;
  const working = [];
  for (const tile of placements) {
    if (!admissionEnabled) {
      working.push(tile);
      continue;
    }
    const decision = admitForestTileByConservativeFrustum({
      bounds: localBounds,
      model: tile.model,
      viewProjection,
    });
    if (decision.admitted) {
      working.push(tile);
      if (decision.reason.startsWith('fail-open')) failOpenAdmits += 1;
    } else {
      rejectedTileIds.push(tile.tileId);
    }
  }

  const admission = {
    enabled: admissionEnabled,
    placementCount: placements.length,
    admitted: working.length,
    rejected: rejectedTileIds.length,
    rejectedTileIds,
    failOpenAdmits,
  };

  const admissionStats = () => Object.freeze({
    enabled: admission.enabled,
    admitted: admission.admitted,
    rejected: admission.rejected,
    rejectedTileIds: Object.freeze(admission.rejectedTileIds.slice()),
    failOpenAdmits: admission.failOpenAdmits,
  });

  if (working.length === 0) {
    return publishPlan({
      shared,
      maxRanges,
      includeGrass,
      commands: [],
      cameraOrigin,
      admission,
      historyByTileId,
      commandPlan: effectiveCommandPlan,
    });
  }

  const floorTotal = minRuns * working.length;
  if (floorTotal > maxRanges) {
    const authoredNote = effectiveCommandPlan === FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL
      ? ` authored-full needs ${minRuns} runs/tile (no root coarse fallback)`
      : '';
    return failClosed(
      'range-budget',
      `Admitted forest tiles need at least ${floorTotal} indexed runs under maxRanges=${maxRanges}${authoredNote}`,
      {
        maxRanges,
        includeGrass,
        conservativeViewAdmission: admissionEnabled,
        cameraOrigin: freezeAnchor(cameraOrigin.east, cameraOrigin.north, cameraOrigin.up ?? 0),
        historyByTileId,
        stats: Object.freeze({
          tileCount: 0,
          placementCount: placements.length,
          admittedTiles: working.length,
          rejectedTiles: rejectedTileIds.length,
          sharedTreeCount: shared.treeCount,
          coveredTrees: 0,
          totalRuns: 0,
          maxRanges,
          minimumRunsPerTile: minRuns,
          minimumTotalRuns: floorTotal,
          commandPlan: effectiveCommandPlan,
          residentBytes: shared.residentBytes.total,
          admission: admissionStats(),
        }),
      },
    );
  }

  const commands = [];
  let remaining = maxRanges;
  for (let i = 0; i < working.length; i++) {
    const tile = working[i];
    const later = working.length - i - 1;
    const reserved = later * minRuns;
    const allowance = remaining - reserved;
    if (allowance < minRuns) {
      return failClosed(
        'range-budget',
        `Near/far pack left tile ${tile.tileId} with allowance ${allowance} < minimum ${minRuns}`,
        {
          maxRanges,
          includeGrass,
          conservativeViewAdmission: admissionEnabled,
          cameraOrigin: freezeAnchor(cameraOrigin.east, cameraOrigin.north, cameraOrigin.up ?? 0),
          historyByTileId,
          stats: Object.freeze({
            tileCount: commands.length,
            packedTiles: commands.length,
            placementCount: placements.length,
            admittedTiles: working.length,
            rejectedTiles: rejectedTileIds.length,
            sharedTreeCount: shared.treeCount,
            coveredTrees: commands.reduce((n, c) => n + c.selection.stats.covered, 0),
            totalRuns: commands.reduce((n, c) => n + c.runs, 0),
            maxRanges,
            remaining,
            allowance,
            minimumRunsPerTile: minRuns,
            residentBytes: shared.residentBytes.total,
            admission: admissionStats(),
          }),
        },
      );
    }

    let selection;
    try {
      if (effectiveCommandPlan === FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL) {
        selection = selectForestTileAuthoredFullRanges(shared.hierarchy, {
          includeGrass,
          maxRanges: allowance,
        });
      } else {
        selection = tagAdaptiveGeometryPlan(selectForestLodRanges(shared.hierarchy, {
          model: tile.model,
          viewProjection,
          width,
          height,
          maxPixelError,
          enterPixels,
          exitPixels,
          previous: tile.previous,
          nearMeters,
          includeGrass,
          voxelBricks: shared.voxelBricks,
          aggregateProxies: shared.aggregateProxies,
          maxRanges: allowance,
          prepared,
          selectorPath,
        }));
      }
    } catch (error) {
      const message = String(error?.message ?? error);
      if (/range budget|Bounded forest LOD range|Authored full forest tile requires/i.test(message)) {
        return failClosed(
          'range-budget',
          `Tile ${tile.tileId} could not fit under allowance ${allowance}: ${message}`,
          {
            maxRanges,
            includeGrass,
            conservativeViewAdmission: admissionEnabled,
            cameraOrigin: freezeAnchor(cameraOrigin.east, cameraOrigin.north, cameraOrigin.up ?? 0),
            historyByTileId,
            stats: Object.freeze({
              tileCount: commands.length,
              packedTiles: commands.length,
              placementCount: placements.length,
              admittedTiles: working.length,
              rejectedTiles: rejectedTileIds.length,
              sharedTreeCount: shared.treeCount,
              coveredTrees: commands.reduce((n, c) => n + c.selection.stats.covered, 0),
              totalRuns: commands.reduce((n, c) => n + c.runs, 0),
              maxRanges,
              remaining,
              allowance,
            minimumRunsPerTile: minRuns,
            commandPlan: effectiveCommandPlan,
            residentBytes: shared.residentBytes.total,
            admission: admissionStats(),
          }),
        },
      );
      }
      throw error;
    }

    if (selection.stats.covered !== shared.treeCount)
      throw Error('Forest tile selection coverage incomplete');
    if (selection.stats.totalRuns > allowance)
      throw RangeError('Forest tile selection exceeded packed allowance');

    commands.push({
      tileId: tile.tileId,
      index: tile.index,
      anchor: tile.anchor,
      distance: tile.distance,
      model: tile.model,
      runs: selection.stats.totalRuns,
      selection,
    });
    remaining -= selection.stats.totalRuns;
  }

  return publishPlan({
    shared,
    maxRanges,
    includeGrass,
    commands,
    cameraOrigin,
    admission,
    historyByTileId,
    commandPlan: effectiveCommandPlan,
  });
}

export function isForestTileLodEnabled(options) {
  return options?.enabled === true;
}
