#!/usr/bin/env node
/**
 * Standalone CPU scale gate for integrated forest hierarchical LOD.
 * Seeded authored tile (sceneSeed 42) + spatially translated copies at 1x/4x/16x.
 * Uses current QA caps only — never raises MAX_TREES / atlas / range budgets.
 * CPU only: ranges, triangles, build/select ms, upload-byte estimates, atlas rejection.
 * Also measures opt-in shared-geometry multi-tile planner (one atlas, global 32 ranges)
 * for 4x/16x beside explicit single-hierarchy rejection. Not GPU/FPS/deploy/runtime wiring.
 */
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import {
  FOREST_LOD_HOST_MAX_RANGES,
  FOREST_LOD_QA_VARIANTS,
  FOREST_LOD_VOXEL_CELL_METERS,
  buildForestLodHierarchy,
  prepareForestLodGeometryCertificate,
  selectForestLodRanges,
} from '../engine/render/forest-lod.mjs';
import {
  FOREST_TILE_LOD_HOST_MAX_RANGES,
  createForestTileSharedGeometry,
  createForestTileGridPlacements,
  forestTileCameraRelativeModel,
  planForestTileLodCommands,
} from '../engine/render/forest-tile-lod.mjs';
import {
  FOREST_VOXEL_MAX_TRIANGLES,
  buildForestVoxelBrickAtlas,
} from '../engine/render/forest-voxel-bricks.mjs';
import {
  FOREST_AGGREGATE_MAX_TRIANGLES,
  buildForestAggregateProxyAtlas,
} from '../engine/render/forest-aggregate-proxy.mjs';

/** Hierarchy admits at most 4096 trees (engine/render/forest-lod.mjs); not exported. */
const FOREST_LOD_MAX_TREES = 4096;
const FOREST_LOD_MAX_NODES = 4096;
const SCENE_SEED = 42;
const SCALES = Object.freeze([1, 4, 16]);
const VIEW_WIDTH = 632;
const VIEW_HEIGHT = 352;
const VIEW_FOV_DEG = 70;
/** Live pre-hoist revision for paired mid-altitude CPU measurement (not a hard-coded ms). */
const PRE_HOIST_BASELINE_REVISION = 'b39d99c94';
/** Historical one-machine prepared median; not a live paired baseline. */
const HISTORICAL_PRE_HOIST_PREPARED_WARM_MEDIAN_MS = 10.116;
/** Baseline planner + relative deps materialized from the same git revision. */
const BASELINE_OWNED_RENDER_FILES = Object.freeze([
  'forest-lod.mjs',
  'forest-tile-lod.mjs',
  'mesh-clusters.mjs',
]);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Prefer process TMP/TEMP, else os.tmpdir(); never a hard-coded machine path. */
function runtimeTempRoot() {
  const fromEnv = process.env.TMP || process.env.TEMP;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
  return tmpdir();
}

/** Unlink only owned files, then rmdir the owned scratch dir (no recursive delete). */
function cleanupOwnedBaselineScratch(scratchDir, ownedFiles = BASELINE_OWNED_RENDER_FILES) {
  if (!scratchDir) return;
  for (const name of ownedFiles) {
    try {
      unlinkSync(resolve(scratchDir, name));
    } catch {
      // Owned file may be absent after a partial materialize.
    }
  }
  try {
    rmdirSync(scratchDir);
  } catch {
    // Leave non-empty unexpected contents; do not recurse.
  }
}

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const translateModel = (x, y, z) => {
  const m = identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
};

/** Column-major perspective * look-down view (matches tests/forest-lod.test.mjs). */
function nadirViewProjection(width, height, fovDeg, eyeHeight, near = 1, far = 20000) {
  const aspect = width / height;
  const f = 1 / Math.tan((fovDeg * Math.PI / 180) * 0.5);
  const view = new Float32Array([
    1, 0, 0, 0,
    0, 0, -1, 0,
    0, 1, 0, 0,
    0, 0, -eyeHeight, 1,
  ]);
  const proj = new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, far / (near - far), -1,
    0, 0, (far * near) / (near - far), 0,
  ]);
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k];
    out[c * 4 + r] = s;
  }
  return out;
}

function loadApis() {
  const scope = {
    window: {},
    Math: Object.assign(Object.create(Math), {
      random() { throw Error('Unseeded forest randomness'); },
    }),
  };
  for (const name of ['world', 'scene', 'terrain/runtime-patch']) {
    vm.runInNewContext(
      readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'),
      scope,
    );
  }
  return scope.window;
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

function indexTriangles(ranges) {
  return ranges.reduce((n, r) => n + r.indexCount / 3, 0);
}

function rangeTriangles(ranges) {
  return {
    runs: ranges.length,
    triangles: indexTriangles(ranges),
  };
}

/** Tile pitch from authored east/north extent + 1 m gutter (preserve density, no overlap). */
function tilePitchMeters(trees) {
  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
  for (const tree of trees) {
    minE = Math.min(minE, tree.east - tree.radius);
    maxE = Math.max(maxE, tree.east + tree.radius);
    minN = Math.min(minN, tree.north - tree.radius);
    maxN = Math.max(maxN, tree.north + tree.radius);
  }
  const span = Math.max(maxE - minE, maxN - minN);
  if (!(span > 0) || !Number.isFinite(span)) throw Error('Finite source tile extent required');
  return Math.ceil(span + 1);
}

/**
 * Spatially translated copies of the same authored tile into one mesh.
 * Shared geometry semantics: identical per-tree topology/index pattern, translated only.
 * Mesh frame: X≈east, Y≈up, Z≈-north (forest-scene axes).
 */
function tileForest(source, scale) {
  if (!Number.isSafeInteger(scale) || scale < 1) throw RangeError('Positive integer scale required');
  const side = Math.round(Math.sqrt(scale));
  if (side * side !== scale) throw RangeError('Scale must be a square tile count (1, 4, 16, …)');
  const pitch = tilePitchMeters(source.trees);
  const srcPos = source.mesh.positions;
  const srcNrm = source.mesh.normals;
  const srcUv = source.mesh.uvs;
  const srcIdx = source.mesh.indices;
  const srcSimp = source.simplified.indices;
  const treeIndexEnd = source.grassRange.start;
  const grassIndexCount = source.grassRange.count;
  const grassVertexStart = source.grassRange.vertexStart;
  const treeVertexCount = grassVertexStart;
  const grassVertexCount = srcPos.length / 3 - grassVertexStart;

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const simplifiedIndices = [];
  const trees = [];
  let vertexBase = 0;

  // Pass 1: trees only (high runs must precede grass for hierarchy).
  for (let tz = 0; tz < side; tz++) {
    for (let tx = 0; tx < side; tx++) {
      const dE = tx * pitch;
      const dN = tz * pitch;
      const dZ = -dN;
      for (let v = 0; v < treeVertexCount; v++) {
        const i = v * 3;
        positions.push(srcPos[i] + dE, srcPos[i + 1], srcPos[i + 2] + dZ);
        normals.push(srcNrm[i], srcNrm[i + 1], srcNrm[i + 2]);
        uvs.push(srcUv[v * 2], srcUv[v * 2 + 1]);
      }
      const indexBase = indices.length;
      for (let i = 0; i < treeIndexEnd; i++) indices.push(srcIdx[i] + vertexBase);
      const simpBase = simplifiedIndices.length;
      for (let i = 0; i < srcSimp.length; i++) simplifiedIndices.push(srcSimp[i] + vertexBase);
      for (const tree of source.trees) {
        trees.push({
          east: tree.east + dE,
          north: tree.north + dN,
          height: tree.height,
          trunkHeight: tree.trunkHeight,
          radius: tree.radius,
          groundHeight: tree.groundHeight,
          indexStart: indexBase + tree.indexStart,
          indexCount: tree.indexCount,
          simplified: {
            firstIndex: simpBase + tree.simplified.firstIndex,
            indexCount: tree.simplified.indexCount,
            errorBoundMeters: tree.simplified.errorBoundMeters,
            errorCertified: true,
          },
        });
      }
      vertexBase += treeVertexCount;
    }
  }

  const grassStart = indices.length;
  // Pass 2: translated grass copies (density-preserving; one contiguous grass range).
  for (let tz = 0; tz < side; tz++) {
    for (let tx = 0; tx < side; tx++) {
      const dE = tx * pitch;
      const dN = tz * pitch;
      const dZ = -dN;
      for (let v = 0; v < grassVertexCount; v++) {
        const srcV = grassVertexStart + v;
        const i = srcV * 3;
        positions.push(srcPos[i] + dE, srcPos[i + 1], srcPos[i + 2] + dZ);
        normals.push(srcNrm[i], srcNrm[i + 1], srcNrm[i + 2]);
        uvs.push(srcUv[srcV * 2], srcUv[srcV * 2 + 1]);
      }
      for (let i = 0; i < grassIndexCount; i++) {
        indices.push(srcIdx[treeIndexEnd + i] - grassVertexStart + vertexBase);
      }
      vertexBase += grassVertexCount;
    }
  }

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      min[a] = Math.min(min[a], v);
      max[a] = Math.max(max[a], v);
    }
  }
  const mesh = {
    name: `forest-tiled-${scale}x`,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    groups: [{ start: 0, count: indices.length, materialIndex: 0 }],
    materials: source.mesh.materials.map(m => ({ ...m })),
    bounds: { min, max },
    frontFace: source.mesh.frontFace,
  };

  return {
    scale,
    side,
    tileCount: scale,
    pitchMeters: pitch,
    trees,
    mesh,
    simplified: {
      indices: new Uint32Array(simplifiedIndices),
      errorCertified: true,
      representation: source.simplified.representation,
    },
    grassRange: { start: grassStart, count: grassIndexCount * scale },
  };
}

function canonicalCost(forest) {
  const treeTris = forest.trees.reduce((n, t) => n + t.indexCount / 3, 0);
  const grassTris = forest.grassRange.count / 3;
  const simplifiedTris = forest.simplified.indices.length / 3;
  return {
    trees: forest.trees.length,
    highTreeTriangles: treeTris,
    grassTriangles: grassTris,
    highTotalTriangles: treeTris + grassTris,
    simplifiedTriangles: simplifiedTris,
    highMeshUploadBytes: meshUploadBytes(forest.mesh),
    simplifiedUploadBytes: forest.simplified.indices.byteLength
      + forest.mesh.positions.byteLength
      + forest.mesh.normals.byteLength
      + forest.mesh.uvs.byteLength,
  };
}

function selectedCost(selection) {
  return {
    covered: selection.stats.covered,
    totalRuns: selection.stats.totalRuns,
    maxRanges: selection.stats.maxRanges,
    rangeBudgetFallback: selection.stats.rangeBudgetFallback,
    high: rangeTriangles(selection.highRanges),
    simplified: rangeTriangles(selection.simplifiedRanges),
    voxel: rangeTriangles(selection.voxelRanges),
    aggregate: rangeTriangles(selection.aggregateRanges),
    selectedTriangles:
      indexTriangles(selection.highRanges)
      + indexTriangles(selection.simplifiedRanges)
      + indexTriangles(selection.voxelRanges)
      + indexTriangles(selection.aggregateRanges),
    nodes: {
      simplified: selection.stats.simplifiedNodes,
      voxel: selection.stats.voxelNodes,
      aggregate: selection.stats.aggregateNodes,
    },
  };
}

function atlasCaps(variant) {
  const qa = FOREST_LOD_QA_VARIANTS[variant];
  return {
    variant,
    maxPixelError: qa.maxPixelError,
    maxRanges: qa.maxRanges,
    voxelCellSizeMeters: qa.voxelCellSizeMeters ?? FOREST_LOD_VOXEL_CELL_METERS,
    voxelMaxAtlasTriangles: qa.voxelMaxAtlasTriangles ?? (FOREST_VOXEL_MAX_TRIANGLES * 4),
    aggregateMaxAtlasTriangles: qa.aggregateMaxAtlasTriangles ?? (FOREST_AGGREGATE_MAX_TRIANGLES * 4),
    aggregateChunkMeters: qa.aggregateChunkMeters,
  };
}

function buildAtlases(hierarchy, forest, caps) {
  const voxelOpts = {
    trees: forest.trees,
    mesh: forest.mesh,
    cellSizeMeters: caps.voxelCellSizeMeters,
    maxAtlasTriangles: caps.voxelMaxAtlasTriangles,
  };
  const aggOpts = {
    trees: forest.trees,
    maxAtlasTriangles: caps.aggregateMaxAtlasTriangles,
    materials: forest.mesh.materials,
    frontFace: forest.mesh.frontFace,
  };
  if (caps.aggregateChunkMeters != null) aggOpts.chunkMeters = caps.aggregateChunkMeters;

  const t0 = performance.now();
  const voxel = buildForestVoxelBrickAtlas(hierarchy, voxelOpts);
  const voxelMs = performance.now() - t0;
  const t1 = performance.now();
  const aggregate = buildForestAggregateProxyAtlas(hierarchy, aggOpts);
  const aggregateMs = performance.now() - t1;

  return {
    voxelMs,
    aggregateMs,
    voxel: {
      certifiedNodes: voxel.stats.certifiedNodes,
      rejectedNodes: voxel.stats.rejectedNodes,
      atlasTriangles: voxel.stats.atlasTriangles,
      uploadBytes: meshUploadBytes(voxel.atlas),
      rejectionReasons: countRejectionReasons(voxel.byNodeId),
      byNodeId: voxel.byNodeId,
    },
    aggregate: {
      certifiedNodes: aggregate.stats.certifiedNodes,
      rejectedNodes: aggregate.stats.rejectedNodes,
      atlasTriangles: aggregate.stats.atlasTriangles,
      uploadBytes: aggregate.stats.atlasBytes ?? meshUploadBytes(aggregate.atlas),
      rejectionReasons: countRejectionReasons(aggregate.byNodeId),
      byNodeId: aggregate.byNodeId,
    },
  };
}

function countRejectionReasons(byNodeId) {
  const reasons = Object.create(null);
  for (const record of byNodeId.values()) {
    if (record.errorCertified) continue;
    const key = record.reason ?? 'unknown';
    reasons[key] = (reasons[key] ?? 0) + 1;
  }
  return reasons;
}

/** Near / mixed / far spatial views over the tiled extent. */
function viewSet(forest) {
  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
  for (const tree of forest.trees) {
    minE = Math.min(minE, tree.east);
    maxE = Math.max(maxE, tree.east);
    minN = Math.min(minN, tree.north);
    maxN = Math.max(maxN, tree.north);
  }
  const midE = (minE + maxE) * 0.5;
  const midN = (minN + maxN) * 0.5;
  // Model translation places the forest relative to a fixed eye; X≈east, Z≈-north.
  return Object.freeze([
    Object.freeze({
      name: 'near',
      kind: 'eye-relative',
      note: 'Ground-level approach toward tile centroid (high expected)',
      model: translateModel(-midE, 2, midN - 8),
      viewProjection: identity(),
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT,
    }),
    Object.freeze({
      name: 'mixed',
      kind: 'nadir',
      note: '750 m nadir over centroid (overflow/fallback band on 1x)',
      model: translateModel(-midE, -750, midN),
      viewProjection: nadirViewProjection(VIEW_WIDTH, VIEW_HEIGHT, VIEW_FOV_DEG, 750),
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT,
    }),
    Object.freeze({
      name: 'far',
      kind: 'nadir',
      note: '5 km nadir over centroid (voxel/aggregate eligible)',
      model: translateModel(-midE, -5000, midN),
      viewProjection: nadirViewProjection(VIEW_WIDTH, VIEW_HEIGHT, VIEW_FOV_DEG, 5000),
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT,
    }),
  ]);
}

function selectViews(hierarchy, atlases, caps, views) {
  const out = [];
  let previous = null;
  for (const view of views) {
    const t0 = performance.now();
    let selection = null;
    let error = null;
    try {
      selection = selectForestLodRanges(hierarchy, {
        model: view.model,
        viewProjection: view.viewProjection,
        width: view.width,
        height: view.height,
        maxPixelError: caps.maxPixelError,
        maxRanges: caps.maxRanges,
        voxelBricks: atlases.voxel.byNodeId,
        aggregateProxies: atlases.aggregate.byNodeId,
        previous,
        includeGrass: true,
      });
      previous = selection;
    } catch (e) {
      error = String(e?.message ?? e);
    }
    const selectMs = performance.now() - t0;
    out.push({
      view: view.name,
      kind: view.kind,
      note: view.note,
      selectMs,
      error,
      selected: selection ? selectedCost(selection) : null,
    });
  }
  return out;
}

function tileCameraOrigin(viewName, midE, midN) {
  if (viewName === 'near') return { east: midE, north: midN - 8, up: 2 };
  if (viewName === 'mixed') return { east: midE, north: midN, up: 750 };
  if (viewName === 'far') return { east: midE, north: midN, up: 5000 };
  throw RangeError(`Unknown tile scale-gate view ${viewName}`);
}

function tileViewProjection(viewName) {
  if (viewName === 'near') return identity();
  if (viewName === 'mixed') return nadirViewProjection(VIEW_WIDTH, VIEW_HEIGHT, VIEW_FOV_DEG, 750);
  if (viewName === 'far') return nadirViewProjection(VIEW_WIDTH, VIEW_HEIGHT, VIEW_FOV_DEG, 5000);
  throw RangeError(`Unknown tile scale-gate view ${viewName}`);
}

function planCost(plan) {
  if (!plan?.ok) {
    return {
      ok: false,
      reason: plan?.reason ?? 'unknown',
      message: plan?.message ?? null,
      tileCount: plan?.stats?.tileCount ?? 0,
      admittedTiles: plan?.stats?.admittedTiles ?? null,
      rejectedTiles: plan?.stats?.rejectedTiles ?? null,
      totalRuns: plan?.stats?.totalRuns ?? 0,
      maxRanges: plan?.stats?.maxRanges ?? FOREST_TILE_LOD_HOST_MAX_RANGES,
      coveredTrees: plan?.stats?.coveredTrees ?? 0,
      minimumTotalRuns: plan?.stats?.minimumTotalRuns ?? null,
      admission: plan?.stats?.admission ?? null,
    };
  }
  const commands = plan.commands.map(command => ({
    tileId: command.tileId,
    runs: command.runs,
    covered: command.selection.stats.covered,
    selectedTriangles:
      indexTriangles(command.selection.highRanges)
      + indexTriangles(command.selection.simplifiedRanges)
      + indexTriangles(command.selection.voxelRanges)
      + indexTriangles(command.selection.aggregateRanges),
    high: rangeTriangles(command.selection.highRanges),
    simplified: rangeTriangles(command.selection.simplifiedRanges),
    voxel: rangeTriangles(command.selection.voxelRanges),
    aggregate: rangeTriangles(command.selection.aggregateRanges),
    fallback: command.selection.stats.rangeBudgetFallback,
  }));
  return {
    ok: true,
    tileCount: plan.stats.tileCount,
    admittedTiles: plan.stats.admittedTiles,
    rejectedTiles: plan.stats.rejectedTiles,
    totalRuns: plan.stats.totalRuns,
    maxRanges: plan.stats.maxRanges,
    coveredTrees: plan.stats.coveredTrees,
    sharedTreeCount: plan.stats.sharedTreeCount,
    commandCount: plan.commands.length,
    selectedTriangles: commands.reduce((n, c) => n + c.selectedTriangles, 0),
    admission: plan.stats.admission,
    commands,
  };
}

/** Perspective VP for admission cameras (WebGPU clip; Z forward in view). */
function perspectiveViewProjection({
  eye,
  target,
  up = [0, 1, 0],
  fovDeg = VIEW_FOV_DEG,
  aspect = VIEW_WIDTH / VIEW_HEIGHT,
  near = 1,
  far = 50000,
} = {}) {
  const zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  const zl = Math.hypot(zx, zy, zz) || 1;
  const z0 = zx / zl, z1 = zy / zl, z2 = zz / zl;
  let xx = up[1] * z2 - up[2] * z1;
  let xy = up[2] * z0 - up[0] * z2;
  let xz = up[0] * z1 - up[1] * z0;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  const yx = z1 * xz - z2 * xy;
  const yy = z2 * xx - z0 * xz;
  const yz = z0 * xy - z1 * xx;
  // Column-major: columns are camera X / Y / Z axes (world → view).
  const view = new Float32Array([
    xx, xy, xz, 0,
    yx, yy, yz, 0,
    z0, z1, z2, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(z0 * eye[0] + z1 * eye[1] + z2 * eye[2]),
    1,
  ]);
  const f = 1 / Math.tan((fovDeg * Math.PI / 180) * 0.5);
  const proj = new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, far / (near - far), -1,
    0, 0, (far * near) / (near - far), 0,
  ]);
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k];
    out[c * 4 + r] = s;
  }
  return out;
}

/**
 * Matched 16x cameras where the expected visible set is spatially meaningful:
 * near-narrow toward a corner cluster; broad-far encompassing the full grid.
 * viewProjection is authored in the same camera-relative mesh frame as the F32
 * models (eye at origin after F64 rebase) — do not re-apply ENU eye offsets.
 */
function admissionCameraCases(placements, pitchMeters) {
  const side = placements.side;
  const extent = (side - 1) * pitchMeters;
  const mid = extent * 0.5;
  // Mesh frame: X≈east, Y≈up, Z≈−north after F64→F32 rebase about camera.
  return Object.freeze([
    Object.freeze({
      name: 'near-narrow',
      note: 'Ground approach toward tile-0-0 corner; expect a small admitted subset',
      cameraOrigin: { east: -25, north: -25, up: 6 },
      viewProjection: perspectiveViewProjection({
        eye: [0, 0, 0],
        target: [pitchMeters * 0.45, 0, -pitchMeters * 0.45],
        near: 1,
        far: 2500,
        fovDeg: 35,
      }),
      expectMeaningfulRejects: true,
    }),
    Object.freeze({
      name: 'broad-far',
      note: 'High wide nadir over grid centroid; expect most/all tiles admitted',
      cameraOrigin: { east: mid, north: mid, up: 4500 },
      viewProjection: perspectiveViewProjection({
        eye: [0, 0, 0], target: [0, -1, 0], up: [0, 0, 1],
        near: 10, far: 80000, fovDeg: 85,
      }),
      expectMeaningfulRejects: false,
    }),
  ]);
}

function median(values) {
  const ordered = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : 0.5 * (ordered[mid - 1] + ordered[mid]);
}

/** Nearest-rank percentile; p in (0,1], empty → null. */
function percentileNearestRank(values, p) {
  const ordered = values.slice().sort((a, b) => a - b);
  if (!ordered.length) return null;
  const idx = Math.min(ordered.length - 1, Math.ceil(p * ordered.length) - 1);
  return ordered[idx];
}

/**
 * Materialize live PRE_HOIST_BASELINE_REVISION forest-lod plus same-revision tile
 * planner deps into a uniquely owned TMP/TEMP/os.tmpdir scratch and dynamic-import.
 * Never treats in-process selectorPath 'reference' as the pre-hoist revision.
 * Caller must invoke cleanupOwnedBaselineScratch on the returned scratchDir.
 */
async function loadLivePreHoistBaselineModules(revision = PRE_HOIST_BASELINE_REVISION) {
  let scratchDir = null;
  const ownedFiles = BASELINE_OWNED_RENDER_FILES.slice();
  try {
    scratchDir = mkdtempSync(join(runtimeTempRoot(), 'forest-mid-b39-'));
    for (const name of ownedFiles) {
      const source = execFileSync(
        'git',
        ['show', `${revision}:engine/render/${name}`],
        { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, cwd: REPO_ROOT },
      );
      if (name === 'forest-lod.mjs' && source.includes('captureForestLodProjectionFrame')) {
        cleanupOwnedBaselineScratch(scratchDir, ownedFiles);
        return {
          ok: false,
          revision,
          error: 'baseline revision unexpectedly contains projection-frame hoist',
        };
      }
      writeFileSync(resolve(scratchDir, name), source);
    }
    const href = `${pathToFileURL(resolve(scratchDir, 'forest-tile-lod.mjs')).href}?rev=${revision}`;
    const mod = await import(href);
    if (typeof mod.planForestTileLodCommands !== 'function'
      || typeof mod.createForestTileSharedGeometry !== 'function') {
      cleanupOwnedBaselineScratch(scratchDir, ownedFiles);
      return { ok: false, revision, error: 'baseline module missing planner exports' };
    }
    return {
      ok: true,
      revision,
      planForestTileLodCommands: mod.planForestTileLodCommands,
      createForestTileSharedGeometry: mod.createForestTileSharedGeometry,
      scratchDir,
      ownedFiles,
    };
  } catch (error) {
    cleanupOwnedBaselineScratch(scratchDir, ownedFiles);
    return { ok: false, revision, error: String(error?.message ?? error) };
  }
}

function warmAdmissionComparison({
  shared,
  placements,
  cameraOrigin,
  viewProjection,
  caps,
  repeats = 8,
}) {
  const modes = [
    Object.freeze({ name: 'all-admitted', conservativeViewAdmission: false }),
    Object.freeze({ name: 'conservative', conservativeViewAdmission: true }),
  ];
  const out = [];
  for (const mode of modes) {
    let previous = null;
    const selectMs = [];
    let last = null;
    for (let i = 0; i < repeats; i++) {
      const t0 = performance.now();
      const plan = planForestTileLodCommands({
        shared,
        tiles: placements.tiles,
        cameraOrigin,
        viewProjection,
        width: VIEW_WIDTH,
        height: VIEW_HEIGHT,
        maxPixelError: caps.maxPixelError,
        maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
        previous,
        includeGrass: true,
        conservativeViewAdmission: mode.conservativeViewAdmission,
      });
      selectMs.push(performance.now() - t0);
      if (plan.ok) previous = plan;
      last = plan;
    }
    out.push({
      mode: mode.name,
      conservativeViewAdmission: mode.conservativeViewAdmission,
      repeats,
      selectMsMedian: median(selectMs),
      selectMsWarmTail: median(selectMs.slice(2)),
      planned: planCost(last),
    });
  }
  return out;
}

/**
 * 16x shared-tile admission gate: near-narrow + broad-far cameras with warmed
 * with/without admission comparison. CPU only; not GPU/FPS acceptance.
 */
function measureSharedTileAdmissionGate(source, pitchMeters) {
  const scale = 16;
  const hierarchy = buildForestLodHierarchy({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
  });
  const placements = createForestTileGridPlacements({
    scale,
    pitchMeters,
    originEast: 0,
    originNorth: 0,
  });
  const cameras = admissionCameraCases(placements, pitchMeters);
  const caps = atlasCaps('tierCap');
  const atlases = buildAtlases(hierarchy, source, caps);
  const shared = createForestTileSharedGeometry({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
    simplified: source.simplified,
    voxelBricks: atlases.voxel.byNodeId,
    aggregateProxies: atlases.aggregate.byNodeId,
    voxelAtlasBytes: atlases.voxel.uploadBytes,
    aggregateAtlasBytes: atlases.aggregate.uploadBytes,
  });
  const cases = cameras.map(camera => {
    // Sanity: models remain F64-rebase → F32 translation only.
    const sampleModel = forestTileCameraRelativeModel(
      placements.tiles[0].anchor,
      camera.cameraOrigin,
    );
    const warmed = warmAdmissionComparison({
      shared,
      placements,
      cameraOrigin: camera.cameraOrigin,
      viewProjection: camera.viewProjection,
      caps,
      repeats: 8,
    });
    const without = warmed.find(w => w.mode === 'all-admitted');
    const withAdmission = warmed.find(w => w.mode === 'conservative');
    return {
      camera: camera.name,
      note: camera.note,
      expectMeaningfulRejects: camera.expectMeaningfulRejects,
      sampleModelTranslation: [sampleModel[12], sampleModel[13], sampleModel[14]],
      warmed,
      meaningfulVisibleSet:
        withAdmission?.planned?.ok
        && withAdmission.planned.admittedTiles > 0
        && withAdmission.planned.admittedTiles <= placements.tileCount
        && (
          camera.expectMeaningfulRejects
            ? withAdmission.planned.rejectedTiles > 0
            : withAdmission.planned.admittedTiles === placements.tileCount
        ),
      baselineAllAdmittedCommands: without?.planned?.commandCount ?? null,
      conservativeCommands: withAdmission?.planned?.commandCount ?? null,
      conservativeRejected: withAdmission?.planned?.rejectedTiles ?? null,
    };
  });
  return {
    scale: '16x',
    tileCount: scale,
    path: 'shared-geometry-conservative-admission',
    pitchMeters,
    sharedTreeCount: hierarchy.treeCount,
    sharedResidentBytes: shared.residentBytes.total,
    cases,
  };
}

/**
 * Independent shared-geometry multi-tile path for square scales.
 * One authored hierarchy/atlas; translated placements; global 32-range plan.
 * Compares geometry/command/resident bytes only — no upload/render performance claim.
 */
function measureSharedTilePath(source, scale, pitchMeters) {
  const t0 = performance.now();
  const hierarchy = buildForestLodHierarchy({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
  });
  const hierarchyMs = performance.now() - t0;
  const result = {
    scale: `${scale}x`,
    tileCount: scale,
    path: 'shared-geometry-global-range',
    pitchMeters,
    hierarchyMs,
    sharedTreeCount: hierarchy.treeCount,
    variants: {},
  };

  let placements;
  try {
    placements = createForestTileGridPlacements({
      scale,
      pitchMeters,
      originEast: 0,
      originNorth: 0,
    });
  } catch (error) {
    result.error = String(error?.message ?? error);
    return result;
  }

  const midE = ((placements.side - 1) * pitchMeters) * 0.5;
  const midN = midE;
  const duplicatedMeshBytes = meshUploadBytes(source.mesh) * scale;
  const views = ['near', 'mixed', 'far'];

  for (const variant of ['default', 'tierCap']) {
    const caps = atlasCaps(variant);
    const atlases = buildAtlases(hierarchy, source, caps);
    const shared = createForestTileSharedGeometry({
      trees: source.trees,
      mesh: source.mesh,
      grassRange: source.grassRange,
      simplified: source.simplified,
      voxelBricks: atlases.voxel.byNodeId,
      aggregateProxies: atlases.aggregate.byNodeId,
      voxelAtlasBytes: atlases.voxel.uploadBytes,
      aggregateAtlasBytes: atlases.aggregate.uploadBytes,
    });
    const selections = [];
    let previous = null;
    for (const viewName of views) {
      const selectMs0 = performance.now();
      const plan = planForestTileLodCommands({
        shared,
        tiles: placements.tiles,
        cameraOrigin: tileCameraOrigin(viewName, midE, midN),
        viewProjection: tileViewProjection(viewName),
        width: VIEW_WIDTH,
        height: VIEW_HEIGHT,
        maxPixelError: caps.maxPixelError,
        maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
        previous,
        includeGrass: true,
      });
      const selectMs = performance.now() - selectMs0;
      if (plan.ok) previous = plan;
      selections.push({
        view: viewName,
        selectMs,
        planned: planCost(plan),
      });
    }
    result.variants[variant] = {
      caps: {
        maxPixelError: caps.maxPixelError,
        maxRanges: caps.maxRanges,
      },
      geometry: {
        sharedMeshBytes: shared.residentBytes.highMesh,
        duplicatedMeshBytesIfCopied: duplicatedMeshBytes,
        sharedResidentBytes: shared.residentBytes.total,
        duplicatedResidentBytesIfCopied:
          duplicatedMeshBytes
          + shared.residentBytes.simplified
          + shared.residentBytes.voxelAtlas * scale
          + shared.residentBytes.aggregateAtlas * scale,
        note: 'Resident bytes are shared once; duplicated* figures are counterfactuals only',
      },
      atlas: {
        voxel: {
          certifiedNodes: atlases.voxel.certifiedNodes,
          rejectedNodes: atlases.voxel.rejectedNodes,
          atlasTriangles: atlases.voxel.atlasTriangles,
          uploadBytes: atlases.voxel.uploadBytes,
        },
        aggregate: {
          certifiedNodes: atlases.aggregate.certifiedNodes,
          rejectedNodes: atlases.aggregate.rejectedNodes,
          atlasTriangles: atlases.aggregate.atlasTriangles,
          uploadBytes: atlases.aggregate.uploadBytes,
        },
      },
      build: {
        voxelMs: atlases.voxelMs,
        aggregateMs: atlases.aggregateMs,
      },
      views: selections,
    };
  }
  return result;
}

function measureScale(source, scale) {
  const tileMs0 = performance.now();
  const forest = tileForest(source, scale);
  const tileMs = performance.now() - tileMs0;
  const canonical = canonicalCost(forest);
  const expectedTrees = source.trees.length * scale;
  const result = {
    scale: `${scale}x`,
    tileCount: forest.tileCount,
    grid: `${forest.side}x${forest.side}`,
    pitchMeters: forest.pitchMeters,
    tileAssembleMs: tileMs,
    expectedTrees,
    canonical,
    hierarchy: null,
    variants: null,
    architectureLimit: null,
  };

  if (expectedTrees > FOREST_LOD_MAX_TREES) {
    result.architectureLimit = {
      gate: 'MAX_TREES',
      cap: FOREST_LOD_MAX_TREES,
      requested: expectedTrees,
      status: 'rejected',
      note: 'Current single-hierarchy LOD cannot admit this tiled scale; caps not raised.',
    };
    // Still attempt build to record the exact engine throw.
    try {
      buildForestLodHierarchy({
        trees: forest.trees,
        mesh: forest.mesh,
        grassRange: forest.grassRange,
      });
      result.architectureLimit.status = 'unexpected-pass';
    } catch (e) {
      result.architectureLimit.engineError = String(e?.message ?? e);
    }
    return result;
  }

  const h0 = performance.now();
  let hierarchy;
  try {
    hierarchy = buildForestLodHierarchy({
      trees: forest.trees,
      mesh: forest.mesh,
      grassRange: forest.grassRange,
    });
  } catch (e) {
    result.architectureLimit = {
      gate: 'hierarchy-build',
      capNodes: FOREST_LOD_MAX_NODES,
      capTrees: FOREST_LOD_MAX_TREES,
      status: 'rejected',
      engineError: String(e?.message ?? e),
      note: 'Hierarchy build failed under current caps; caps not raised.',
    };
    return result;
  }
  const hierarchyMs = performance.now() - h0;
  result.hierarchy = {
    buildMs: hierarchyMs,
    treeCount: hierarchy.treeCount,
    nodeCount: hierarchy.nodeCount,
    canonicalHighRuns: hierarchy.root.highRanges.length,
    canonicalSimplifiedRuns: hierarchy.root.simplifiedRanges.length,
    canonicalHighTriangles: indexTriangles(hierarchy.root.highRanges),
    canonicalSimplifiedTriangles: indexTriangles(hierarchy.root.simplifiedRanges),
  };

  const views = viewSet(forest);
  result.variants = {};
  for (const variant of ['default', 'tierCap']) {
    const caps = atlasCaps(variant);
    const atlases = buildAtlases(hierarchy, forest, caps);
    const selections = selectViews(hierarchy, atlases, caps, views);
    result.variants[variant] = {
      caps: {
        maxPixelError: caps.maxPixelError,
        maxRanges: caps.maxRanges,
        voxelCellSizeMeters: caps.voxelCellSizeMeters,
        voxelMaxAtlasTriangles: caps.voxelMaxAtlasTriangles,
        aggregateMaxAtlasTriangles: caps.aggregateMaxAtlasTriangles,
        aggregateChunkMeters: caps.aggregateChunkMeters ?? null,
      },
      build: {
        voxelMs: atlases.voxelMs,
        aggregateMs: atlases.aggregateMs,
        totalAtlasMs: atlases.voxelMs + atlases.aggregateMs,
      },
      atlas: {
        voxel: {
          certifiedNodes: atlases.voxel.certifiedNodes,
          rejectedNodes: atlases.voxel.rejectedNodes,
          atlasTriangles: atlases.voxel.atlasTriangles,
          uploadBytes: atlases.voxel.uploadBytes,
          rejectionReasons: atlases.voxel.rejectionReasons,
        },
        aggregate: {
          certifiedNodes: atlases.aggregate.certifiedNodes,
          rejectedNodes: atlases.aggregate.rejectedNodes,
          atlasTriangles: atlases.aggregate.atlasTriangles,
          uploadBytes: atlases.aggregate.uploadBytes,
          rejectionReasons: atlases.aggregate.rejectionReasons,
        },
      },
      uploadBytes: {
        highMesh: canonical.highMeshUploadBytes,
        simplified: canonical.simplifiedUploadBytes,
        voxelAtlas: atlases.voxel.uploadBytes,
        aggregateAtlas: atlases.aggregate.uploadBytes,
        totalEager:
          canonical.highMeshUploadBytes
          + canonical.simplifiedUploadBytes
          + atlases.voxel.uploadBytes
          + atlases.aggregate.uploadBytes,
        note: 'Eager residency: selection does not shrink CPU upload estimate',
      },
      views: selections,
    };
  }
  return result;
}

function planFingerprint(plan) {
  if (!plan?.ok) {
    return JSON.stringify({
      ok: false,
      reason: plan?.reason ?? null,
      message: plan?.message ?? null,
      admitted: plan?.stats?.admittedTiles ?? null,
      rejected: plan?.stats?.rejectedTiles ?? null,
    });
  }
  return JSON.stringify({
    ok: true,
    commands: plan.commands.map(c => ({
      tileId: c.tileId,
      runs: c.runs,
      high: c.selection.highRanges,
      simplified: c.selection.simplifiedRanges,
      voxel: c.selection.voxelRanges,
      aggregate: c.selection.aggregateRanges,
      levels: [...c.selection.levels.entries()].sort((a, b) => a[0] - b[0]),
      stats: c.selection.stats,
    })),
    stats: {
      tileCount: plan.stats.tileCount,
      coveredTrees: plan.stats.coveredTrees,
      totalRuns: plan.stats.totalRuns,
      admittedTiles: plan.stats.admittedTiles,
      rejectedTiles: plan.stats.rejectedTiles,
    },
  });
}

/**
 * Alternating warmed prepared vs reference selector A/B on shared multi-tile plans.
 * Camera/view never key the certificate; atlas Map identity must match.
 * CPU only — not FPS/GPU acceptance.
 */
function measurePreparedSelectorAb(source, pitchMeters) {
  const caps = atlasCaps('tierCap');
  const hierarchy = buildForestLodHierarchy({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
  });
  const atlases = buildAtlases(hierarchy, source, caps);
  const shared = createForestTileSharedGeometry({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
    simplified: source.simplified,
    voxelBricks: atlases.voxel.byNodeId,
    aggregateProxies: atlases.aggregate.byNodeId,
    voxelAtlasBytes: atlases.voxel.uploadBytes,
    aggregateAtlasBytes: atlases.aggregate.uploadBytes,
  });
  // Explicit prepare identity check (shared already embeds the certificate).
  const prepared = prepareForestLodGeometryCertificate(hierarchy, {
    voxelBricks: atlases.voxel.byNodeId,
    aggregateProxies: atlases.aggregate.byNodeId,
  });
  const cases = [];
  for (const scale of SCALES) {
    const placements = createForestTileGridPlacements({
      scale,
      pitchMeters,
      originEast: 0,
      originNorth: 0,
    });
    const cameras = admissionCameraCases(placements, pitchMeters).map(camera => ({
      name: camera.name,
      cameraOrigin: camera.cameraOrigin,
      viewProjection: camera.viewProjection,
      conservativeViewAdmission: camera.expectMeaningfulRejects,
    }));
    // Movement sample: shift the broad camera slightly with hysteresis retained.
    cameras.push({
      name: 'broad-move',
      cameraOrigin: {
        east: cameras[1].cameraOrigin.east + pitchMeters * 0.15,
        north: cameras[1].cameraOrigin.north + pitchMeters * 0.1,
        up: cameras[1].cameraOrigin.up,
      },
      viewProjection: cameras[1].viewProjection,
      conservativeViewAdmission: false,
    });
    for (const camera of cameras) {
      const samples = { reference: [], prepared: [] };
      let previousRef = null;
      let previousPrep = null;
      let lastRef = null;
      let lastPrep = null;
      const repeats = 12;
      for (let i = 0; i < repeats; i++) {
        const path = i % 2 === 0 ? 'reference' : 'prepared';
        const t0 = performance.now();
        const plan = planForestTileLodCommands({
          shared,
          tiles: placements.tiles,
          cameraOrigin: camera.cameraOrigin,
          viewProjection: camera.viewProjection,
          width: VIEW_WIDTH,
          height: VIEW_HEIGHT,
          maxPixelError: caps.maxPixelError,
          maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
          previous: path === 'reference' ? previousRef : previousPrep,
          includeGrass: true,
          conservativeViewAdmission: camera.conservativeViewAdmission,
          selectorPath: path,
        });
        const dt = performance.now() - t0;
        samples[path].push(dt);
        if (path === 'reference') {
          lastRef = plan;
          if (plan.ok) previousRef = plan;
        } else {
          lastPrep = plan;
          if (plan.ok) previousPrep = plan;
        }
      }
      const warmMedian = arr => median(arr.slice(2));
      const refMs = warmMedian(samples.reference);
      const prepMs = warmMedian(samples.prepared);
      const equivalent = planFingerprint(lastRef) === planFingerprint(lastPrep);
      cases.push({
        scale: `${scale}x`,
        camera: camera.name,
        equivalent,
        referenceWarmMedianMs: refMs,
        preparedWarmMedianMs: prepMs,
        speedup: refMs > 0 ? refMs / prepMs : null,
        improved: equivalent && prepMs < refMs,
        planned: planCost(lastPrep),
        preparedCertificateNodes: shared.hierarchy.nodeCount,
      });
    }
  }
  const improvedCases = cases.filter(c => c.improved);
  const allEquivalent = cases.every(c => c.equivalent);
  const medianSpeedup = median(cases.map(c => c.speedup).filter(v => Number.isFinite(v)));
  return {
    path: 'prepared-geometry-selector-ab',
    allEquivalent,
    improvedCaseCount: improvedCases.length,
    caseCount: cases.length,
    medianSpeedup,
    acceptPreparedDefault: allEquivalent && improvedCases.length >= Math.ceil(cases.length * 0.5)
      && medianSpeedup > 1.05,
    cases,
  };
}

/**
 * Paired warmed mid-altitude probe: 16 shared tiles, default QA caps, nadir
 * 500 m. Alternates live PRE_HOIST_BASELINE_REVISION planner vs current candidate
 * under the same fixture/runtime. Reports warm median/p95 and exact route
 * fingerprint equality. Does not use selectorPath 'reference' as the old
 * revision. CPU only — not FPS/GPU acceptance. If the live baseline cannot be
 * loaded, omits computed speedup and retains 10.116 as historical only.
 */
async function measurePreparedMidAltitude500m(source, pitchMeters) {
  const caps = atlasCaps('default');
  const hierarchy = buildForestLodHierarchy({
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
  });
  const atlases = buildAtlases(hierarchy, source, caps);
  const sharedInputs = {
    trees: source.trees,
    mesh: source.mesh,
    grassRange: source.grassRange,
    simplified: source.simplified,
    voxelBricks: atlases.voxel.byNodeId,
    aggregateProxies: atlases.aggregate.byNodeId,
    voxelAtlasBytes: atlases.voxel.uploadBytes,
    aggregateAtlasBytes: atlases.aggregate.uploadBytes,
  };
  const sharedCandidate = createForestTileSharedGeometry(sharedInputs);
  const placements = createForestTileGridPlacements({
    scale: 16,
    pitchMeters,
    originEast: 0,
    originNorth: 0,
  });
  const mid = (placements.side - 1) * pitchMeters * 0.5;
  const cameraOrigin = { east: mid, north: mid, up: 500 };
  const viewProjection = nadirViewProjection(VIEW_WIDTH, VIEW_HEIGHT, VIEW_FOV_DEG, 500);
  const planArgs = {
    tiles: placements.tiles,
    cameraOrigin,
    viewProjection,
    width: VIEW_WIDTH,
    height: VIEW_HEIGHT,
    maxPixelError: caps.maxPixelError,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    includeGrass: true,
    conservativeViewAdmission: false,
    selectorPath: 'prepared',
  };

  const baseline = await loadLivePreHoistBaselineModules(PRE_HOIST_BASELINE_REVISION);
  const common = {
    path: 'prepared-mid-altitude-500m',
    scale: '16x',
    variant: 'default',
    eyeHeightMeters: 500,
    repeats: 14,
    warmDiscard: 2,
    dominantStage: 'projectForestLodError (per-node AABB/model; shared across tier metres)',
    optimization: 'captureForestLodProjectionFrame once per visited node',
    baselineRevision: PRE_HOIST_BASELINE_REVISION,
    historicalPreHoistPreparedWarmMedianMs: HISTORICAL_PRE_HOIST_PREPARED_WARM_MEDIAN_MS,
    note: 'Paired warm alternating trials; no FPS/visual claim. Historical 10.116 ms is not a live baseline.',
  };

  try {
    if (!baseline.ok) {
      // Still time the candidate alone so the gate remains useful; no fabricated speedup.
      const candidateSamples = [];
      let previousCand = null;
      let lastCand = null;
      for (let i = 0; i < 7; i++) {
        const t0 = performance.now();
        const plan = planForestTileLodCommands({
          ...planArgs,
          shared: sharedCandidate,
          previous: previousCand,
        });
        candidateSamples.push(performance.now() - t0);
        lastCand = plan;
        if (plan.ok) previousCand = plan;
      }
      const warmCand = candidateSamples.slice(2);
      return {
        ...common,
        baselineMeasured: false,
        baselineLoadError: baseline.error,
        exactRouteEqual: null,
        baselineWarmMedianMs: null,
        baselineWarmP95Ms: null,
        candidateWarmMedianMs: median(warmCand),
        candidateWarmP95Ms: percentileNearestRank(warmCand, 0.95),
        speedupVsLiveBaseline: null,
        planned: planCost(lastCand),
      };
    }

    const sharedBaseline = baseline.createForestTileSharedGeometry(sharedInputs);
    const samples = { baseline: [], candidate: [] };
    let previousBase = null;
    let previousCand = null;
    let lastBase = null;
    let lastCand = null;
    for (let i = 0; i < 14; i++) {
      const lane = i % 2 === 0 ? 'baseline' : 'candidate';
      const t0 = performance.now();
      let plan;
      if (lane === 'baseline') {
        plan = baseline.planForestTileLodCommands({
          ...planArgs,
          shared: sharedBaseline,
          previous: previousBase,
        });
      } else {
        plan = planForestTileLodCommands({
          ...planArgs,
          shared: sharedCandidate,
          previous: previousCand,
        });
      }
      const dt = performance.now() - t0;
      samples[lane].push(dt);
      if (lane === 'baseline') {
        lastBase = plan;
        if (plan.ok) previousBase = plan;
      } else {
        lastCand = plan;
        if (plan.ok) previousCand = plan;
      }
    }
    const warmBase = samples.baseline.slice(2);
    const warmCand = samples.candidate.slice(2);
    const baselineMedian = median(warmBase);
    const candidateMedian = median(warmCand);
    const exactRouteEqual = planFingerprint(lastBase) === planFingerprint(lastCand);
    return {
      ...common,
      baselineMeasured: true,
      baselineScratchOwned: true,
      baselineOwnedFiles: baseline.ownedFiles,
      exactRouteEqual,
      baselineWarmMedianMs: baselineMedian,
      baselineWarmP95Ms: percentileNearestRank(warmBase, 0.95),
      candidateWarmMedianMs: candidateMedian,
      candidateWarmP95Ms: percentileNearestRank(warmCand, 0.95),
      speedupVsLiveBaseline:
        Number.isFinite(baselineMedian) && Number.isFinite(candidateMedian) && candidateMedian > 0
          ? baselineMedian / candidateMedian
          : null,
      planned: planCost(lastCand),
    };
  } finally {
    cleanupOwnedBaselineScratch(baseline.scratchDir, baseline.ownedFiles);
  }
}

export async function runForestLodScaleGate() {
  const apis = loadApis();
  const sceneMs0 = performance.now();
  const scene = createForestScene({
    apis,
    maxSpheres: 32,
    playerIndex: 0,
    bodyCenter: { x: 0, y: 0, z: 0 },
    bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3,
    playerCollisionRadius: 0.36,
    playerGroundOffset: 0.89,
    sceneSeed: SCENE_SEED,
    includeLodRepresentations: true,
  });
  const sceneMs = performance.now() - sceneMs0;
  const source = scene.forest;
  if (!source.simplified?.indices?.length) throw Error('LOD representations required');

  const pitchMeters = tilePitchMeters(source.trees);
  const scales = SCALES.map(scale => measureScale(source, scale));
  const sharedTileScales = SCALES
    .filter(scale => scale > 1)
    .map(scale => measureSharedTilePath(source, scale, pitchMeters));
  const sharedTileAdmission = measureSharedTileAdmissionGate(source, pitchMeters);
  const preparedSelectorAb = measurePreparedSelectorAb(source, pitchMeters);
  const preparedMidAltitude500m = await measurePreparedMidAltitude500m(source, pitchMeters);
  return {
    scope: 'CPU-only forest LOD scale gate. No GPU/FPS/deploy/runtime claim.',
    source: {
      sceneSeed: SCENE_SEED,
      sceneBuildMs: sceneMs,
      trees: source.trees.length,
      highTriangles: source.mesh.indices.length / 3,
      simplifiedTriangles: source.simplified.indices.length / 3,
      grassTriangles: source.grassRange.count / 3,
      pitchMeters,
    },
    caps: {
      maxTrees: FOREST_LOD_MAX_TREES,
      maxNodes: FOREST_LOD_MAX_NODES,
      hostMaxRanges: FOREST_LOD_HOST_MAX_RANGES,
      tileHostMaxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
      qa: {
        default: atlasCaps('default'),
        tierCap: atlasCaps('tierCap'),
      },
    },
    scales,
    sharedTileScales,
    sharedTileAdmission,
    preparedSelectorAb,
    preparedMidAltitude500m,
    unresolvedRuntimeGates: [
      'GPU image / lit forest visual acceptance (see docs/forest-lod-live-gate.md)',
      'Native/wgpu parity and MetalFX (unimplemented)',
      'Browser/RHI wiring for shared-geometry multi-tile planner / view admission',
      'Multi-tile single-hierarchy above MAX_TREES=4096',
      'FPS / frame-time (CPU gate only; no upload/render performance claim)',
    ],
  };
}

function printReport(report) {
  const lines = [];
  lines.push('# Forest LOD CPU scale gate');
  lines.push(`source seed=${report.source.sceneSeed} trees=${report.source.trees} pitch=${report.source.pitchMeters}m`);
  lines.push(`caps MAX_TREES=${report.caps.maxTrees} HOST_MAX_RANGES=${report.caps.hostMaxRanges}`);
  for (const s of report.scales) {
    if (s.architectureLimit) {
      lines.push(`${s.scale}: REJECT ${s.architectureLimit.gate} requestedTrees=${s.expectedTrees} cap=${s.architectureLimit.cap ?? s.architectureLimit.capTrees} (${s.architectureLimit.engineError ?? s.architectureLimit.note})`);
      continue;
    }
    lines.push(`${s.scale}: trees=${s.hierarchy.treeCount} nodes=${s.hierarchy.nodeCount} hierarchyMs=${s.hierarchy.buildMs.toFixed(1)}`);
    lines.push(`  canonical highTris=${s.canonical.highTotalTriangles} simpTris=${s.canonical.simplifiedTriangles} uploadB=${s.canonical.highMeshUploadBytes + s.canonical.simplifiedUploadBytes}`);
    for (const [name, v] of Object.entries(s.variants)) {
      lines.push(`  ${name}: voxel ${v.atlas.voxel.certifiedNodes}cert/${v.atlas.voxel.rejectedNodes}rej/${v.atlas.voxel.atlasTriangles}tris ${v.build.voxelMs.toFixed(1)}ms; agg ${v.atlas.aggregate.certifiedNodes}cert/${v.atlas.aggregate.rejectedNodes}rej ${v.build.aggregateMs.toFixed(1)}ms; eagerUploadB=${v.uploadBytes.totalEager}`);
      for (const view of v.views) {
        if (view.error) {
          lines.push(`    ${view.view}: ERROR ${view.error}`);
          continue;
        }
        const sel = view.selected;
        lines.push(`    ${view.view}: runs=${sel.totalRuns}/${sel.maxRanges} selTris=${sel.selectedTriangles} (H${sel.high.triangles}/S${sel.simplified.triangles}/V${sel.voxel.triangles}/A${sel.aggregate.triangles}) fallback=${sel.rangeBudgetFallback} ${view.selectMs.toFixed(2)}ms`);
      }
    }
  }
  for (const s of report.sharedTileScales ?? []) {
    if (s.error) {
      lines.push(`sharedTile ${s.scale}: ERROR ${s.error}`);
      continue;
    }
    lines.push(`sharedTile ${s.scale}: tiles=${s.tileCount} sharedTrees=${s.sharedTreeCount} hierarchyMs=${s.hierarchyMs.toFixed(1)}`);
    for (const [name, v] of Object.entries(s.variants)) {
      lines.push(`  ${name}: sharedResidentB=${v.geometry.sharedResidentBytes} vs duplicatedCounterfactualB=${v.geometry.duplicatedResidentBytesIfCopied}`);
      for (const view of v.views) {
        const p = view.planned;
        if (!p.ok) {
          lines.push(`    ${view.view}: FAIL ${p.reason} ${p.message ?? ''}`.trim());
          continue;
        }
        lines.push(`    ${view.view}: ok commands=${p.commandCount} runs=${p.totalRuns}/${p.maxRanges} covered=${p.coveredTrees} selTris=${p.selectedTriangles} ${view.selectMs.toFixed(2)}ms`);
      }
    }
  }
  const admission = report.sharedTileAdmission;
  if (admission) {
    lines.push(`sharedTileAdmission ${admission.scale}: tiles=${admission.tileCount} sharedTrees=${admission.sharedTreeCount} residentB=${admission.sharedResidentBytes}`);
    for (const c of admission.cases ?? []) {
      lines.push(`  ${c.camera}: meaningful=${c.meaningfulVisibleSet} baselineCmds=${c.baselineAllAdmittedCommands} admitCmds=${c.conservativeCommands} rejected=${c.conservativeRejected}`);
      for (const w of c.warmed ?? []) {
        const p = w.planned;
        if (!p?.ok) {
          lines.push(`    ${w.mode}: FAIL ${p?.reason ?? 'unknown'} medianMs=${w.selectMsMedian?.toFixed?.(2)}`);
          continue;
        }
        lines.push(`    ${w.mode}: cmds=${p.commandCount} admitted=${p.admittedTiles} rejected=${p.rejectedTiles} runs=${p.totalRuns}/${p.maxRanges} warmMedianMs=${w.selectMsWarmTail.toFixed(2)}`);
      }
    }
  }
  const ab = report.preparedSelectorAb;
  if (ab) {
    lines.push(`preparedSelectorAb equivalent=${ab.allEquivalent} improved=${ab.improvedCaseCount}/${ab.caseCount} medianSpeedup=${ab.medianSpeedup?.toFixed?.(3)} acceptDefault=${ab.acceptPreparedDefault}`);
    for (const c of ab.cases ?? []) {
      lines.push(`  ${c.scale} ${c.camera}: eq=${c.equivalent} ref=${c.referenceWarmMedianMs.toFixed(2)}ms prep=${c.preparedWarmMedianMs.toFixed(2)}ms speedup=${c.speedup?.toFixed?.(3)} improved=${c.improved}`);
    }
  }
  const mid = report.preparedMidAltitude500m;
  if (mid) {
    if (mid.baselineMeasured) {
      lines.push(
        `preparedMidAltitude500m vs=${mid.baselineRevision} exactRouteEqual=${mid.exactRouteEqual}`
        + ` baselineWarm median/p95=${mid.baselineWarmMedianMs.toFixed(2)}/${mid.baselineWarmP95Ms.toFixed(2)}ms`
        + ` candidateWarm median/p95=${mid.candidateWarmMedianMs.toFixed(2)}/${mid.candidateWarmP95Ms.toFixed(2)}ms`
        + ` speedup=${mid.speedupVsLiveBaseline?.toFixed?.(2)}`
        + ` historicalPreHoistMs=${mid.historicalPreHoistPreparedWarmMedianMs}(historical-only)`,
      );
    } else {
      lines.push(
        `preparedMidAltitude500m baselineMeasured=false rev=${mid.baselineRevision}`
        + ` loadError=${mid.baselineLoadError}`
        + ` candidateWarm median/p95=${mid.candidateWarmMedianMs?.toFixed?.(2)}/${mid.candidateWarmP95Ms?.toFixed?.(2)}ms`
        + ` speedup=omitted historicalPreHoistMs=${mid.historicalPreHoistPreparedWarmMedianMs}(historical-only)`,
      );
    }
  }
  lines.push(`unresolved: ${report.unresolvedRuntimeGates.join('; ')}`);
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await runForestLodScaleGate();
  console.log(printReport(report));
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
}
