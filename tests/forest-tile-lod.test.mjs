import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import {
  FOREST_LOD_HOST_MAX_RANGES,
  FOREST_LOD_PREPARED_VERSION,
  FOREST_LOD_QA_VARIANTS,
  FOREST_LOD_VOXEL_CELL_METERS,
  buildForestLodHierarchy,
} from '../engine/render/forest-lod.mjs';
import { buildForestVoxelBrickAtlas } from '../engine/render/forest-voxel-bricks.mjs';
import { buildForestAggregateProxyAtlas } from '../engine/render/forest-aggregate-proxy.mjs';
import {
  FOREST_TILE_LOD_ENABLED_DEFAULT,
  FOREST_TILE_LOD_HOST_MAX_RANGES,
  FOREST_TILE_LOD_MAX_TILES,
  FOREST_TILE_SHARED_VERSION,
  FOREST_TILE_VIEW_ADMISSION_DEFAULT,
  FOREST_TILE_COMMAND_PLAN_ADAPTIVE,
  FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
  authoredForestTileFullRunCount,
  admitForestTileByConservativeFrustum,
  createForestTileSharedGeometry,
  resolveForestTileCommandPlan,
  selectForestTileAuthoredFullRanges,
  createForestTileGridPlacements,
  forestTileCameraRelativeModel,
  forestTileSharedGeometryBounds,
  minimumForestTileRuns,
  planForestTileLodCommands,
  isForestTileLodEnabled,
} from '../engine/render/forest-tile-lod.mjs';

function loadApis() {
  const scope = {
    window: {},
    Math: Object.assign(Object.create(Math), {
      random() { throw Error('Unseeded forest randomness'); },
    }),
  };
  for (const name of ['world', 'scene', 'terrain/runtime-patch']) {
    vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
  }
  return scope.window;
}

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

test('admission includes protruding atlas geometry and fails open without its bounds', () => {
  const model = identity();
  model[12] = 2;
  const viewProjection = identity();
  const admitted = shared => admitForestTileByConservativeFrustum({
    bounds: forestTileSharedGeometryBounds(shared), model, viewProjection,
  }).admitted;
  assert.equal(admitted(sharedFromSynthetic()), false);
  const hinted = {errorCertified:true,ranges:[{firstIndex:0,indexCount:3}]};
  for (const key of ['voxelBricks', 'aggregateProxies']) {
    assert.equal(admitted(sharedFromSynthetic({[key]:new Map([[0,{
      ...hinted,bounds:{min:[-2,0,0],max:[0,1,1]},
    }]])})),true);
    assert.equal(admitted(sharedFromSynthetic({[key]:new Map([[0,hinted]])})),true);
  }
});

function nadirViewProjection(width, height, fovDeg = 70, eyeHeight = 5000, near = 1, far = 20000) {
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

/** Two trees + contiguous grass; high runs merge with grass under root coverage. */
function syntheticForest() {
  const positions = new Float32Array([
    0, 0, 0, 1, 0, 0, 0.5, 2, 0,
    4, 0, 0, 5, 0, 0, 4.5, 2, 0,
    // Dedicated grass strip (emitted ground-adjacent geometry).
    0, 0, 0.2, 5, 0, 0.2, 2.5, 0.4, 0.2,
  ]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const trees = [
    {
      east: 0, north: 0, height: 2, radius: 0.2, indexStart: 0, indexCount: 3,
      simplified: { firstIndex: 0, indexCount: 3, errorBoundMeters: 0.25, errorCertified: true },
    },
    {
      east: 4, north: 0, height: 2, radius: 0.2, indexStart: 3, indexCount: 3,
      simplified: { firstIndex: 3, indexCount: 3, errorBoundMeters: 0.25, errorCertified: true },
    },
  ];
  return {
    mesh: { positions, indices, normals: new Float32Array(positions.length), uvs: new Float32Array(positions.length / 3 * 2) },
    simplified: { indices: new Uint32Array([0, 1, 2, 3, 4, 5]) },
    trees,
    grassRange: { start: 6, count: 3 },
  };
}

function sharedFromSynthetic(extra = {}) {
  const forest = syntheticForest();
  return createForestTileSharedGeometry({
    trees: forest.trees,
    mesh: forest.mesh,
    grassRange: forest.grassRange,
    simplified: forest.simplified,
    ...extra,
  });
}

test('forest tile LOD stays OFF by default and reuses the host 32-range budget', () => {
  assert.equal(FOREST_TILE_LOD_ENABLED_DEFAULT, false);
  assert.equal(FOREST_TILE_VIEW_ADMISSION_DEFAULT, false);
  assert.equal(isForestTileLodEnabled({}), false);
  assert.equal(isForestTileLodEnabled({ enabled: true }), true);
  assert.equal(FOREST_TILE_LOD_HOST_MAX_RANGES, FOREST_LOD_HOST_MAX_RANGES);
  assert.equal(FOREST_TILE_LOD_HOST_MAX_RANGES, 32);
  assert.equal(FOREST_TILE_LOD_MAX_TILES, 16);
});

test('shared geometry builds one hierarchy and does not copy atlas maps per tile', () => {
  const bricks = new Map();
  const aggregates = new Map();
  const shared = sharedFromSynthetic({
    voxelBricks: bricks,
    aggregateProxies: aggregates,
    voxelAtlasBytes: 100,
    aggregateAtlasBytes: 40,
  });
  assert.equal(shared.version, FOREST_TILE_SHARED_VERSION);
  assert.equal(shared.treeCount, 2);
  assert.equal(shared.prepared?.version, FOREST_LOD_PREPARED_VERSION);
  assert.ok(shared.prepared);
  assert.equal(shared.prepared.hierarchy, undefined);
  assert.equal(shared.prepared.voxelBricks, undefined);
  assert.equal(shared.voxelBricks, bricks);
  assert.equal(shared.aggregateProxies, aggregates);
  assert.equal(shared.residentBytes.voxelAtlas, 100);
  assert.equal(shared.residentBytes.aggregateAtlas, 40);
  assert.ok(shared.residentBytes.total >= shared.residentBytes.highMesh);
  assert.ok(shared.localBounds);
  assert.ok(shared.localBounds.max[0] >= 5);
  assert.ok(shared.localBounds.max[1] >= 0.4, 'grass/ground strip included in tile bounds');
  const grid = createForestTileGridPlacements({ scale: 4, pitchMeters: 10 });
  assert.equal(grid.tileCount, 4);
  assert.equal(grid.tiles[3].anchor.east, 10);
  assert.equal(grid.tiles[3].anchor.north, 10);
  assert.throws(
    () => createForestTileGridPlacements({ scale: 25, pitchMeters: 10 }),
    /bounded planner input/i,
  );
});

test('camera-relative model uses F64 anchor subtract with Z≈-north', () => {
  const model = forestTileCameraRelativeModel(
    { east: 100.5, north: 40, up: 2 },
    { east: 100, north: 30, up: 0 },
  );
  assert.equal(model[12], 0.5);
  assert.equal(model[13], 2);
  assert.equal(model[14], -10);
});

test('coverage: multi-tile plan keeps every admitted tree and grass exactly once per tile', () => {
  const shared = sharedFromSynthetic();
  const grid = createForestTileGridPlacements({ scale: 4, pitchMeters: 20 });
  const plan = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: 10, north: 10, up: 2 },
    viewProjection: identity(),
    width: 640,
    height: 360,
    maxPixelError: 1,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.commands.length, 4);
  assert.equal(plan.stats.admission.enabled, false);
  assert.equal(plan.stats.admittedTiles, 4);
  assert.equal(plan.stats.rejectedTiles, 0);
  assert.equal(plan.stats.coveredTrees, shared.treeCount * 4);
  assert.ok(plan.stats.totalRuns <= FOREST_TILE_LOD_HOST_MAX_RANGES);
  for (const command of plan.commands) {
    assert.equal(command.selection.stats.covered, shared.treeCount);
    const grassEnd = shared.grassRange.start + shared.grassRange.count;
    assert.ok(command.selection.highRanges.some(r =>
      r.firstIndex <= shared.grassRange.start
      && r.firstIndex + r.indexCount >= grassEnd));
  }
  assert.equal(plan.byTileId.size, 4);
});

test('overflow: fail-closed when visible tiles cannot fit the global 32 budget', () => {
  const shared = sharedFromSynthetic();
  const minRuns = minimumForestTileRuns(shared.hierarchy, { includeGrass: true });
  assert.equal(minRuns, 1);
  const grid = createForestTileGridPlacements({ scale: 4, pitchMeters: 20 });
  const plan = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: 0, north: 0, up: 2 },
    viewProjection: identity(),
    width: 640,
    height: 360,
    maxPixelError: 1,
    maxRanges: 3,
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, 'range-budget');
  assert.equal(plan.commands.length, 0);
  assert.equal(plan.stats.minimumTotalRuns, 4);
  assert.equal(plan.stats.admission.rejected, 0);
  assert.throws(
    () => planForestTileLodCommands({
      shared,
      tiles: grid.tiles,
      cameraOrigin: { east: 0, north: 0, up: 2 },
      viewProjection: identity(),
      width: 640,
      height: 360,
      maxRanges: 64,
    }),
    /host 32 indexed-range budget/i,
  );
});

test('mixed and far views pack under one shared budget with deterministic near-first order', () => {
  const shared = sharedFromSynthetic();
  const grid = createForestTileGridPlacements({ scale: 4, pitchMeters: 50 });
  const width = 632;
  const height = 352;

  const mixed = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: 25, north: 25, up: 750 },
    viewProjection: nadirViewProjection(width, height, 70, 750),
    width,
    height,
    maxPixelError: 2,
  });
  assert.equal(mixed.ok, true);
  assert.ok(mixed.stats.totalRuns <= 32);
  for (let i = 1; i < mixed.commands.length; i++) {
    assert.ok(mixed.commands[i - 1].distance <= mixed.commands[i].distance + 1e-9);
  }

  const far = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: 25, north: 25, up: 5000 },
    viewProjection: nadirViewProjection(width, height, 70, 5000),
    width,
    height,
    maxPixelError: 2,
    previous: mixed,
  });
  assert.equal(far.ok, true);
  assert.equal(far.stats.coveredTrees, shared.treeCount * 4);
  assert.ok(far.stats.totalRuns <= 32);
  assert.equal(far.stats.residentBytes, shared.residentBytes.total);
});

test('planner rejects raising the global budget and bounds tile input', () => {
  const shared = sharedFromSynthetic();
  assert.equal(buildForestLodHierarchy({
    trees: syntheticForest().trees,
    mesh: syntheticForest().mesh,
    grassRange: syntheticForest().grassRange,
  }).treeCount, 2);
  assert.throws(
    () => planForestTileLodCommands({
      shared,
      tiles: [],
      cameraOrigin: { east: 0, north: 0 },
      viewProjection: identity(),
      width: 64,
      height: 64,
    }),
    /Bounded forest tile placement/i,
  );
});

test('conservative admission: offscreen / touching / crossing / behind / F64 rebase', () => {
  const shared = sharedFromSynthetic();
  const bounds = forestTileSharedGeometryBounds(shared);
  assert.ok(bounds.max[0] >= 5 && bounds.max[1] >= 0.4);

  // Touching clip plane (x=1) fails open / retains — mesh-cluster contract.
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds: { min: [1, 0, 0.2], max: [1.2, 0.4, 0.5] },
      model: identity(),
      viewProjection: identity(),
    }).admitted,
    true,
  );

  // Crossing frustum edge retains.
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds: { min: [0.5, -0.1, 0.2], max: [1.5, 0.4, 0.8] },
      model: identity(),
      viewProjection: identity(),
    }).admitted,
    true,
  );

  // Wholly offscreen rejects.
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds,
      model: (() => { const m = identity(); m[12] = 40; return m; })(),
      viewProjection: identity(),
    }).admitted,
    false,
  );

  // Behind camera under perspective rejects; near-plane / depth-zero straddle fails open.
  const perspective = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, -1, 0]);
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds: { min: [-0.1, -0.1, -3], max: [0.1, 0.1, -2] },
      model: identity(),
      viewProjection: perspective,
    }).admitted,
    false,
  );
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds: { min: [-0.1, -0.1, -0.1], max: [0.1, 0.1, 0.1] },
      model: identity(),
      viewProjection: identity(),
    }).admitted,
    true,
  );
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds: { min: [-0.1, -0.1, 2], max: [0.1, 0.1, 3] },
      model: identity(),
      viewProjection: perspective,
    }).admitted,
    true,
  );

  // Precision / huge magnitudes fail open.
  const huge = identity();
  huge[0] = 3e38;
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds: { min: [1e308, 0, 0.5], max: [1e308, 0, 0.5] },
      model: huge,
      viewProjection: huge,
    }).admitted,
    true,
  );

  // F64 rebase: large ENU origins, camera-relative F32 model stays finite/visible.
  const origin = 1e8;
  const grid = createForestTileGridPlacements({
    scale: 4,
    pitchMeters: 20,
    originEast: origin,
    originNorth: origin,
  });
  const camera = { east: origin + 0.5, north: origin, up: 0 };
  const model = forestTileCameraRelativeModel(grid.tiles[0].anchor, camera);
  assert.equal(model[12], -0.5);
  assert.equal(
    admitForestTileByConservativeFrustum({
      bounds,
      model,
      viewProjection: identity(),
    }).admitted,
    true,
  );

  const visible = planForestTileLodCommands({
    shared,
    tiles: [grid.tiles[0]],
    cameraOrigin: camera,
    viewProjection: identity(),
    width: 640,
    height: 360,
    conservativeViewAdmission: true,
  });
  assert.equal(visible.ok, true);
  assert.equal(visible.stats.admittedTiles, 1);
  assert.equal(visible.stats.rejectedTiles, 0);

  const off = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: origin + 500, north: origin + 500, up: 2 },
    viewProjection: identity(),
    width: 640,
    height: 360,
    conservativeViewAdmission: true,
  });
  assert.equal(off.ok, true);
  assert.equal(off.stats.admission.enabled, true);
  assert.equal(off.stats.admittedTiles, 0);
  assert.equal(off.stats.rejectedTiles, 4);
  assert.equal(off.commands.length, 0);
  assert.equal(off.stats.coveredTrees, 0);
});

test('admission keeps budget on visible tiles only and preserves re-entry history', () => {
  const shared = sharedFromSynthetic();
  // Compact anchors so identity VP can admit the near cluster; one far tile rejects.
  const tiles = Object.freeze([
    Object.freeze({ id: 'near-a', index: 0, anchor: Object.freeze({ east: 0, north: 0, up: 0 }) }),
    Object.freeze({ id: 'near-b', index: 1, anchor: Object.freeze({ east: 0.4, north: 0, up: 0 }) }),
    Object.freeze({ id: 'near-c', index: 2, anchor: Object.freeze({ east: 0, north: 0.4, up: 0 }) }),
    Object.freeze({ id: 'far-x', index: 3, anchor: Object.freeze({ east: 80, north: 0, up: 0 }) }),
  ]);
  const cameraNear = { east: 0.2, north: 0.2, up: 0 };
  const baseline = planForestTileLodCommands({
    shared,
    tiles,
    cameraOrigin: cameraNear,
    viewProjection: identity(),
    width: 640,
    height: 360,
    maxPixelError: 1,
  });
  assert.equal(baseline.commands.length, 4);

  const partial = planForestTileLodCommands({
    shared,
    tiles,
    cameraOrigin: cameraNear,
    viewProjection: identity(),
    width: 640,
    height: 360,
    maxPixelError: 1,
    conservativeViewAdmission: true,
    previous: baseline,
  });
  assert.equal(partial.ok, true);
  assert.ok(partial.stats.rejectedTiles >= 1);
  assert.ok(partial.stats.admittedTiles >= 1);
  assert.equal(
    partial.stats.admittedTiles + partial.stats.rejectedTiles,
    tiles.length,
  );
  assert.equal(partial.stats.coveredTrees, shared.treeCount * partial.stats.admittedTiles);
  assert.equal(partial.commands.length, partial.stats.admittedTiles);
  assert.ok(partial.stats.admission.rejectedTileIds.includes('far-x'));
  // Rejected tiles retain prior selection in history for re-entry hysteresis.
  for (const id of partial.stats.admission.rejectedTileIds) {
    assert.ok(partial.historyByTileId.has(id), `history retained for rejected ${id}`);
    assert.equal(partial.byTileId.has(id), false);
  }

  // Re-enter: move camera so the far tile's camera-relative model returns inside NDC.
  const reenter = planForestTileLodCommands({
    shared,
    tiles,
    cameraOrigin: { east: 80, north: 0, up: 0 },
    viewProjection: identity(),
    width: 640,
    height: 360,
    maxPixelError: 1,
    conservativeViewAdmission: true,
    previous: partial,
  });
  assert.equal(reenter.ok, true);
  assert.ok(reenter.stats.admittedTiles >= 1);
  assert.ok(reenter.byTileId.has('far-x'));
  assert.equal(reenter.historyByTileId.get('far-x'), reenter.byTileId.get('far-x'));
  assert.ok(partial.historyByTileId.has('far-x'));
  for (const command of reenter.commands) {
    assert.equal(command.selection.stats.covered, shared.treeCount);
  }

  // Overflow still fail-closed on admitted set — rejects are not used to hide budget pressure.
  const overflowTiles = tiles.filter(t => t.id !== 'far-x');
  const overflow = planForestTileLodCommands({
    shared,
    tiles: overflowTiles,
    cameraOrigin: cameraNear,
    viewProjection: identity(),
    width: 640,
    height: 360,
    maxPixelError: 1,
    maxRanges: 2,
    conservativeViewAdmission: true,
  });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.reason, 'range-budget');
  assert.equal(overflow.stats.admission.rejected, 0);
  assert.equal(overflow.stats.admittedTiles, 3);
});

function planFingerprint(plan) {
  if (!plan.ok) {
    return JSON.stringify({
      ok: false,
      reason: plan.reason,
      message: plan.message,
      admitted: plan.stats?.admittedTiles ?? null,
      rejected: plan.stats?.rejectedTiles ?? null,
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

test('prepared vs reference A/B: 1/4/16 narrow/broad + movement keep exact tiers/ranges', () => {
  const shared = sharedFromSynthetic();
  assert.equal(shared.prepared?.version, FOREST_LOD_PREPARED_VERSION);
  const cameras = [
    {
      name: 'narrow',
      cameraOrigin: { east: -5, north: -5, up: 3 },
      viewProjection: identity(),
      conservativeViewAdmission: true,
    },
    {
      name: 'broad',
      cameraOrigin: { east: 20, north: 20, up: 80 },
      viewProjection: nadirViewProjection(640, 360, 85, 80),
      conservativeViewAdmission: false,
    },
  ];
  for (const scale of [1, 4, 16]) {
    const grid = createForestTileGridPlacements({ scale, pitchMeters: 20 });
    for (const camera of cameras) {
      let previousRef = null;
      let previousPrep = null;
      // Movement: two successive origins with hysteresis history retained.
      const origins = [
        camera.cameraOrigin,
        {
          east: camera.cameraOrigin.east + 4,
          north: camera.cameraOrigin.north + 2,
          up: camera.cameraOrigin.up,
        },
      ];
      for (const cameraOrigin of origins) {
        const reference = planForestTileLodCommands({
          shared,
          tiles: grid.tiles,
          cameraOrigin,
          viewProjection: camera.viewProjection,
          width: 640,
          height: 360,
          maxPixelError: 1,
          previous: previousRef,
          conservativeViewAdmission: camera.conservativeViewAdmission,
          selectorPath: 'reference',
        });
        const prepared = planForestTileLodCommands({
          shared,
          tiles: grid.tiles,
          cameraOrigin,
          viewProjection: camera.viewProjection,
          width: 640,
          height: 360,
          maxPixelError: 1,
          previous: previousPrep,
          conservativeViewAdmission: camera.conservativeViewAdmission,
          selectorPath: 'prepared',
        });
        assert.equal(
          planFingerprint(prepared),
          planFingerprint(reference),
          `${scale}x ${camera.name}`,
        );
        if (reference.ok) previousRef = reference;
        if (prepared.ok) previousPrep = prepared;
      }
    }
  }
  assert.throws(
    () => planForestTileLodCommands({
      shared,
      tiles: createForestTileGridPlacements({ scale: 1, pitchMeters: 20 }).tiles,
      cameraOrigin: { east: 0, north: 0, up: 2 },
      viewProjection: identity(),
      width: 64,
      height: 64,
      selectorPath: 'nope',
    }),
    /selectorPath must be auto\|prepared\|reference/i,
  );
});

test('alternating prepared and reference frames remain equal on seed42 16-tile', () => {
  const apis = loadApis();
  const scene = createForestScene({
    apis, maxSpheres: 32, playerIndex: 0,
    bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3,
    playerCollisionRadius: 0.36, playerGroundOffset: 0.89, sceneSeed: 42,
    includeLodRepresentations: true,
  });
  const forest = scene.forest;
  const hierarchy = buildForestLodHierarchy({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
  });
  const caps = FOREST_LOD_QA_VARIANTS.tierCap;
  const voxel = buildForestVoxelBrickAtlas(hierarchy, {
    trees: forest.trees, mesh: forest.mesh, cellSizeMeters: FOREST_LOD_VOXEL_CELL_METERS,
    maxAtlasTriangles: caps.voxelMaxAtlasTriangles,
  });
  const aggregate = buildForestAggregateProxyAtlas(hierarchy, {
    trees: forest.trees, mesh: forest.mesh,
    maxAtlasTriangles: caps.aggregateMaxAtlasTriangles,
    chunkMeters: caps.aggregateChunkMeters,
  });
  const shared = createForestTileSharedGeometry({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
    simplified: forest.simplified, voxelBricks: voxel.byNodeId,
    aggregateProxies: aggregate.byNodeId,
  });
  const pitch = 197;
  const grid = createForestTileGridPlacements({ scale: 16, pitchMeters: pitch });
  const cameraOrigin = {
    east: (grid.side - 1) * pitch * 0.5,
    north: (grid.side - 1) * pitch * 0.5,
    up: 4500,
  };
  const viewProjection = nadirViewProjection(632, 352, 85, 4500);
  let previousRef = null;
  let previousPrep = null;
  for (let i = 0; i < 12; i++) {
    const path = i % 2 === 0 ? 'reference' : 'prepared';
    const plan = planForestTileLodCommands({
      shared, tiles: grid.tiles, cameraOrigin, viewProjection,
      width: 632, height: 352, maxPixelError: caps.maxPixelError,
      previous: path === 'reference' ? previousRef : previousPrep,
      selectorPath: path,
    });
    assert.equal(plan.ok, true);
    if (path === 'reference') previousRef = plan;
    else previousPrep = plan;
  }
  assert.equal(planFingerprint(previousPrep), planFingerprint(previousRef));
});

test('resolveForestTileCommandPlan admits adaptive default and full; rejects malformed', () => {
  assert.equal(resolveForestTileCommandPlan(null), FOREST_TILE_COMMAND_PLAN_ADAPTIVE);
  assert.equal(resolveForestTileCommandPlan('adaptive'), FOREST_TILE_COMMAND_PLAN_ADAPTIVE);
  assert.equal(resolveForestTileCommandPlan('full'), FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL);
  assert.equal(resolveForestTileCommandPlan('coarse'), null);
});

test('authored-full vs adaptive: equal tree coverage with relaxed budget, distinct geometry labels', () => {
  const shared = sharedFromSynthetic();
  const grid = createForestTileGridPlacements({ scale: 4, pitchMeters: 20 });
  const viewProjection = nadirViewProjection(640, 360, 70, 40);
  const adaptive = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: 10, north: 10, up: 40 },
    viewProjection,
    width: 640,
    height: 360,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    conservativeViewAdmission: false,
    commandPlan: FOREST_TILE_COMMAND_PLAN_ADAPTIVE,
  });
  const authored = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: 10, north: 10, up: 40 },
    viewProjection,
    width: 640,
    height: 360,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    conservativeViewAdmission: false,
    commandPlan: FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
  });
  assert.equal(adaptive.ok, true);
  assert.equal(authored.ok, true);
  assert.equal(adaptive.stats.coveredTrees, authored.stats.coveredTrees);
  assert.equal(adaptive.stats.tileCount, authored.stats.tileCount);
  assert.equal(adaptive.commandPlan, FOREST_TILE_COMMAND_PLAN_ADAPTIVE);
  assert.equal(authored.commandPlan, FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL);
  const adaptiveRuns = adaptive.commands.reduce((n, c) => n + c.selection.stats.simplifiedRuns
    + c.selection.stats.voxelRuns + c.selection.stats.aggregateRuns, 0);
  const authoredRuns = authored.commands.reduce((n, c) => n + c.selection.stats.simplifiedRuns
    + c.selection.stats.voxelRuns + c.selection.stats.aggregateRuns, 0);
  assert.equal(authoredRuns, 0);
  assert.ok(adaptiveRuns >= 0);
  assert.notEqual(
    JSON.stringify(adaptive.commands.map(c => ({
      tileId: c.tileId,
      geometryPlan: c.geometryPlan,
      high: c.selection.highRanges,
      simplified: c.selection.simplifiedRanges,
    }))),
    JSON.stringify(authored.commands.map(c => ({
      tileId: c.tileId,
      geometryPlan: c.geometryPlan,
      high: c.selection.highRanges,
      simplified: c.selection.simplifiedRanges,
    }))),
  );
  const need = authoredForestTileFullRunCount(shared.hierarchy, { includeGrass: true });
  if (need > 1) {
    assert.throws(
      () => selectForestTileAuthoredFullRanges(shared.hierarchy, { maxRanges: need - 1 }),
      /Authored full forest tile requires/i,
    );
  }
});

test('seed-42 16-tile mid 500m: adaptive fits host cap; authored-full fails closed', () => {
  const apis = loadApis();
  const scene = createForestScene({
    apis, maxSpheres: 32, playerIndex: 0,
    bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3,
    playerCollisionRadius: 0.36, playerGroundOffset: 0.89, sceneSeed: 42,
    includeLodRepresentations: true,
  });
  const forest = scene.forest;
  const hierarchy = buildForestLodHierarchy({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
  });
  const voxel = buildForestVoxelBrickAtlas(hierarchy, {
    trees: forest.trees, mesh: forest.mesh, cellSizeMeters: FOREST_LOD_VOXEL_CELL_METERS,
  });
  const aggregate = buildForestAggregateProxyAtlas(hierarchy, { trees: forest.trees, mesh: forest.mesh });
  const perTileFull = authoredForestTileFullRunCount(hierarchy, { includeGrass: true });
  assert.ok(perTileFull >= 1);
  const shared = createForestTileSharedGeometry({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
    simplified: forest.simplified, voxelBricks: voxel.byNodeId,
    aggregateProxies: aggregate.byNodeId,
    commandPlan: FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
  });
  assert.equal(shared.commandPlan, FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL);
  const pitch = 197;
  const grid = createForestTileGridPlacements({ scale: 16, pitchMeters: pitch });
  const aspect = 632 / 352;
  const f = 1 / Math.tan((70 * Math.PI / 180) * 0.5);
  const eyeHeight = 500;
  const midEast = ((grid.side - 1) * pitch) / 2;
  const view = new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, -eyeHeight, 1]);
  const proj = new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, 20000 / (1 - 20000), -1,
    0, 0, (20000 * 1) / (1 - 20000), 0,
  ]);
  const viewProjection = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += proj[k * 4 + r] * view[c * 4 + k];
    viewProjection[c * 4 + r] = s;
  }
  const adaptive = planForestTileLodCommands({
    shared: createForestTileSharedGeometry({
      trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
      simplified: forest.simplified, voxelBricks: voxel.byNodeId,
      aggregateProxies: aggregate.byNodeId,
    }),
    tiles: grid.tiles,
    cameraOrigin: { east: midEast, north: midEast, up: eyeHeight },
    viewProjection,
    width: 632,
    height: 352,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    conservativeViewAdmission: false,
    selectorPath: 'prepared',
    commandPlan: FOREST_TILE_COMMAND_PLAN_ADAPTIVE,
  });
  const full = planForestTileLodCommands({
    shared,
    tiles: grid.tiles,
    cameraOrigin: { east: midEast, north: midEast, up: eyeHeight },
    viewProjection,
    width: 632,
    height: 352,
    maxRanges: FOREST_TILE_LOD_HOST_MAX_RANGES,
    conservativeViewAdmission: false,
    commandPlan: FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL,
  });
  assert.equal(adaptive.ok, true);
  assert.equal(adaptive.stats.coveredTrees, 17408);
  const floorTotal = perTileFull * 16;
  if (floorTotal > FOREST_TILE_LOD_HOST_MAX_RANGES) {
    assert.equal(full.ok, false);
    assert.equal(full.reason, 'range-budget');
    assert.match(full.message, /authored-full needs \d+ runs\/tile/i);
    assert.equal(full.stats.minimumRunsPerTile, perTileFull);
    assert.equal(full.stats.minimumTotalRuns, floorTotal);
  } else {
    assert.equal(full.ok, true);
    assert.equal(full.stats.coveredTrees, 17408);
    assert.equal(full.stats.totalRuns, floorTotal);
    assert.equal(full.commandPlan, FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL);
    assert.notEqual(full.stats.totalRuns, adaptive.stats.totalRuns);
    assert.equal(
      full.commands.every(c => c.geometryPlan === FOREST_TILE_COMMAND_PLAN_AUTHORED_FULL
        && c.selection.stats.simplifiedRuns === 0 && c.selection.stats.voxelRuns === 0),
      true,
    );
    assert.equal(
      adaptive.commands.some(c => c.geometryPlan === FOREST_TILE_COMMAND_PLAN_ADAPTIVE),
      true,
    );
  }
});
