import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import {
  FOREST_LOD_ENABLED_DEFAULT, FOREST_LOD_OPEN_STAGES, FOREST_LOD_REPRESENTATIONS,
  FOREST_LOD_MAX_RANGES, FOREST_LOD_HOST_MAX_RANGES, FOREST_LOD_VOXEL_CELL_METERS,
  FOREST_LOD_VOXEL_OCCUPANCY, FOREST_LOD_QA_VARIANTS, FOREST_LOD_PREPARED_VERSION,
  buildForestLodHierarchy, prepareForestLodGeometryCertificate,
  isForestLodPreparedCertificate, projectForestLodError, selectForestLodRanges,
  forestLodShadowMeshes, isForestLodEnabled,
} from '../engine/render/forest-lod.mjs';
import { buildForestVoxelBrickAtlas } from '../engine/render/forest-voxel-bricks.mjs';
import { createStaticWorldLayer } from '../engine/render/static-world-layer.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const translateModel = (x, y, z) => {
  const m = identity(); m[12] = x; m[13] = y; m[14] = z; return m;
};

/** Column-major perspective * look-down view for the 632×352 / 70° nadir contract. */
function nadirViewProjection(width, height, fovDeg = 70, eyeHeight = 5000, near = 1, far = 20000) {
  const aspect = width / height;
  const f = 1 / Math.tan((fovDeg * Math.PI / 180) * .5);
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

function syntheticForest() {
  // Two trees along +X with high then simplified index runs.
  const positions = new Float32Array([
    0, 0, 0, 1, 0, 0, .5, 2, 0, // tree0 high tris verts 0..2
    4, 0, 0, 5, 0, 0, 4.5, 2, 0, // tree1
  ]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const simplified = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const trees = [
    { east: 0, north: 0, height: 2, radius: .2, indexStart: 0, indexCount: 3,
      simplified: { firstIndex: 0, indexCount: 3, errorBoundMeters: .25, errorCertified: true } },
    { east: 4, north: 0, height: 2, radius: .2, indexStart: 3, indexCount: 3,
      simplified: { firstIndex: 3, indexCount: 3, errorBoundMeters: .25, errorCertified: true } },
  ];
  return {
    mesh: { positions, indices },
    simplified: { indices: simplified },
    trees,
    grassRange: { start: 6, count: 0 },
  };
}

/** Eight trees with contiguous high runs and gapped simplified runs (pad slots must not draw). */
function interleavedBudgetForest() {
  const treeCount = 8;
  const positions = new Float32Array(treeCount * 9);
  const highIndices = [];
  const simplifiedSlots = [];
  const trees = [];
  for (let i = 0; i < treeCount; i++) {
    const base = i * 3;
    positions[base * 3 + 0] = i * 4;
    positions[base * 3 + 1] = 0;
    positions[base * 3 + 2] = 0;
    positions[base * 3 + 3] = i * 4 + 1;
    positions[base * 3 + 4] = 0;
    positions[base * 3 + 5] = 0;
    positions[base * 3 + 6] = i * 4 + .5;
    positions[base * 3 + 7] = 2;
    positions[base * 3 + 8] = 0;
    highIndices.push(base, base + 1, base + 2);
  }
  const simplifiedStart = highIndices.length;
  for (let i = 0; i < treeCount; i++) {
    const first = simplifiedStart + i * 6;
    simplifiedSlots.push(i * 3, i * 3 + 1, i * 3 + 2, 0, 0, 0);
    trees.push({
      east: i * 4, north: 0, height: 2, radius: .2,
      indexStart: i * 3, indexCount: 3,
      simplified: {
        firstIndex: first, indexCount: 3,
        errorBoundMeters: .25, errorCertified: true,
      },
    });
  }
  const grassStart = simplifiedStart + treeCount * 6;
  const indices = new Uint32Array([...highIndices, ...simplifiedSlots, 0, 1, 2]);
  return {
    mesh: { positions, indices },
    trees,
    grassRange: { start: grassStart, count: 3 },
  };
}

function assertWithinBudget(selection) {
  const { highRuns, simplifiedRuns, voxelRuns, aggregateRuns, totalRuns, maxRanges } = selection.stats;
  assert.equal(totalRuns, highRuns + simplifiedRuns + voxelRuns + aggregateRuns);
  assert.ok(totalRuns <= maxRanges, `total ${totalRuns} > budget ${maxRanges}`);
  assert.equal(selection.highRanges.length, highRuns);
  assert.equal(selection.simplifiedRanges.length, simplifiedRuns);
}

function loadApis() {
  const scope = { window: {}, Math: Object.assign(Object.create(Math), { random() { throw Error('Unseeded forest randomness'); } }) };
  for (const name of ['world', 'scene', 'terrain/runtime-patch'])
    vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
  return scope.window;
}

test('forest LOD stays OFF by default and only aggregate-proxy remains open', () => {
  assert.equal(FOREST_LOD_ENABLED_DEFAULT, false);
  assert.equal(isForestLodEnabled({}), false);
  assert.equal(isForestLodEnabled({ enabled: false }), false);
  assert.equal(isForestLodEnabled({ enabled: true }), true);
  assert.deepEqual(FOREST_LOD_OPEN_STAGES, []);
  assert.deepEqual(FOREST_LOD_REPRESENTATIONS, ['high', 'simplified', 'voxel', 'aggregate']);
  assert.equal(FOREST_LOD_HOST_MAX_RANGES, 32);
  assert.equal(FOREST_LOD_VOXEL_CELL_METERS, 2);
  assert.equal(FOREST_LOD_VOXEL_OCCUPANCY, 'triangle-sat');
  assert.equal(FOREST_LOD_QA_VARIANTS.default.maxRanges, 32);
  assert.equal(FOREST_LOD_QA_VARIANTS.default.voxelCellSizeMeters, 2);
  assert.equal(FOREST_LOD_QA_VARIANTS.default.enabled, true);
});

test('default authored scene skips simplified indices and does not allocate voxel bricks', () => {
  const apis = loadApis();
  const scene = createForestScene({
    apis, maxSpheres: 32, playerIndex: 0, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3, playerCollisionRadius: .36, playerGroundOffset: .89, sceneSeed: 42,
  });
  assert.equal(scene.forest.simplified, null);
  assert.equal(scene.forest.trees.every(t => t.simplified === undefined), true);
  assert.equal(scene.forest.mesh.indices.length / 3, 79632);
  assert.equal('voxel' in scene.forest, false);
});

test('near selection keeps high detail while far joins into simplified coverage', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy(forest);
  const vp = identity();
  const near = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 3), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
  });
  assert.equal(near.stats.covered, 2);
  assert.ok(near.highRanges.length >= 1);
  assert.equal(near.simplifiedRanges.length, 0);
  assert.equal(near.voxelRanges.length, 0);
  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 400), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
  });
  assert.equal(far.stats.covered, 2);
  assert.ok(far.simplifiedRanges.length >= 1);
  assert.equal(far.highRanges.filter(r => r.firstIndex < 6).length, 0);
  assert.equal(far.stats.simplifiedNodes >= 1, true);
});

test('split and join preserve exact once-only tree coverage', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy({ ...forest, maxLeafTrees: 1 });
  assert.equal(hierarchy.root.kind, 'split');
  assert.equal(hierarchy.root.children.length, 2);
  const mid = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 80), viewProjection: identity(), width: 800, height: 600,
    maxPixelError: .5, enterPixels: .2, exitPixels: .8,
  });
  assert.equal(mid.stats.covered, hierarchy.treeCount);
  const highCount = mid.highRanges.reduce((n, r) => n + r.indexCount, 0);
  const simplifiedCount = mid.simplifiedRanges.reduce((n, r) => n + r.indexCount, 0);
  assert.equal(highCount + simplifiedCount, 6);
});

test('projected-error contract is platform-neutral metres-to-pixels with conservative bounds', () => {
  const bounds = { min: [-.5, 0, -.5], max: [.5, 2, .5] };
  const near = projectForestLodError({
    bounds, errorBoundMeters: .25, model: translateModel(0, 0, 4), viewProjection: identity(),
    width: 1000, height: 1000,
  });
  const far = projectForestLodError({
    bounds, errorBoundMeters: .25, model: translateModel(0, 0, 400), viewProjection: identity(),
    width: 1000, height: 1000,
  });
  assert.equal(near.eligibleSimplified, true);
  assert.equal(far.eligibleSimplified, true);
  assert.ok(near.pixelErrorUpper > far.pixelErrorUpper);
  assert.equal(projectForestLodError({
    bounds, errorBoundMeters: .25, model: translateModel(0, 0, .2), viewProjection: identity(),
    width: 100, height: 100,
  }).reason, 'near-plane-or-inside');
  // Selector reuses one AABB/model frame across simplified/voxel/aggregate metres;
  // public per-call results must stay bit-stable for those shared inputs.
  const model = translateModel(0, -500, 0);
  const vp = nadirViewProjection(632, 352, 70, 500);
  const errors = [0.5, 1.25, 4];
  const once = errors.map(errorBoundMeters => projectForestLodError({
    bounds, errorBoundMeters, model, viewProjection: vp, width: 632, height: 352,
  }));
  const again = errors.map(errorBoundMeters => projectForestLodError({
    bounds, errorBoundMeters, model, viewProjection: vp, width: 632, height: 352,
  }));
  assert.deepEqual(again, once);
  assert.ok(once.every(p => p.eligibleSimplified && Number.isFinite(p.pixelErrorUpper)));
  assert.ok(once[0].pixelErrorUpper < once[2].pixelErrorUpper);
});

test('F64 rebase of large anchors stays stable after camera-relative model translation', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy(forest);
  const anchor = 1e15;
  const layer = createStaticWorldLayer({
    meshes: [{}, {}],
    meshClusters: [null, null],
    anchor: [anchor, 0, 0],
    axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    makeViewProjection: identity,
    meshLod: { hierarchy, meshIndex: 1, enabled: true, maxPixelError: 1 },
  });
  const frame = { renderWidth: 640, renderHeight: 360, fov: 60, sunDir: { x: 0, y: 1, z: 0 }, sunIntensity: 1, enableSun: true };
  const capture = layer.captureFrame();
  const near = capture.createForView({
    viewId: 'mono', renderOrigin: { x: anchor, y: 0, z: 0 }, camPos: { x: 0, y: 0, z: 0 },
  }, frame);
  assert.equal(near.length, 2);
  assert.ok(Array.isArray(near[1].indexRanges));
  assert.ok(Math.abs(near[1].frame[12]) < 1e-3, 'F64 subtract before F32 keeps translation small');
  capture.discard();
  layer.dispose();
});

test('hysteresis keeps simplified until exit band and does not chatter at the enter edge', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy(forest);
  const vp = identity();
  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 500), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 1, enterPixels: .5, exitPixels: 2,
  });
  assert.ok(far.simplifiedRanges.length >= 1);
  const edge = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 120), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 1, enterPixels: .5, exitPixels: 2, previous: far,
  });
  assert.ok(edge.simplifiedRanges.length >= 1, 'prior simplified retained inside exit band');
  const close = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 5), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 1, enterPixels: .5, exitPixels: 2, previous: edge,
  });
  assert.equal(close.simplifiedRanges.length, 0);
  assert.ok(close.highRanges.length >= 1);
});

test('voxel hysteresis retains cluster bricks inside the exit band then fail-closes without bricks', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy(forest);
  const atlas = buildForestVoxelBrickAtlas(hierarchy, { trees: forest.trees, mesh: forest.mesh, cellSizeMeters: 2 });
  const vp = identity();
  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 8000), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 4, enterPixels: 1, exitPixels: 12, voxelBricks: atlas.byNodeId,
  });
  assert.ok(far.stats.voxelNodes >= 1);
  const edge = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 2000), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 4, enterPixels: 1, exitPixels: 12, previous: far, voxelBricks: atlas.byNodeId,
  });
  assert.ok(edge.stats.voxelNodes >= 1, 'prior voxel retained inside exit band');
  const noBricks = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 8000), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 4, enterPixels: 1, exitPixels: 12, previous: far, voxelBricks: null,
  });
  assert.equal(noBricks.voxelRanges.length, 0);
  assert.ok(noBricks.simplifiedRanges.length >= 1, 'missing voxel map fails closed to simplified');
});

test('single-root range overflow fallback covers fragmentation and recovers history', () => {
  const forest = interleavedBudgetForest();
  const hierarchy = buildForestLodHierarchy({ ...forest, maxLeafTrees: 1 });
  assert.equal(FOREST_LOD_MAX_RANGES, 256);
  assert.equal(hierarchy.root.simplifiedRanges.length, 8, 'gapped simplified stays fragmented');
  assert.equal(hierarchy.root.highRanges.length, 1, 'contiguous high joins without pad indices');
  const vp = identity();
  const budget = 4;

  const unconstrained = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 750), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
  });
  assert.equal(unconstrained.stats.rangeBudgetFallback, false);
  assert.equal(unconstrained.stats.maxRanges, FOREST_LOD_MAX_RANGES);
  assert.ok(unconstrained.stats.simplifiedRuns + unconstrained.stats.highRuns > budget);

  const near = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 3), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: budget,
  });
  assert.equal(near.stats.covered, hierarchy.treeCount);
  assert.equal(near.stats.rangeBudgetFallback, false);
  assert.equal(near.stats.maxRanges, budget);
  assertWithinBudget(near);
  assert.ok(near.highRanges.some(r => r.firstIndex === forest.grassRange.start));
  const nearIndexCount = [...near.highRanges, ...near.simplifiedRanges]
    .reduce((n, r) => n + r.indexCount, 0);
  assert.equal(nearIndexCount, hierarchy.treeCount * 3 + forest.grassRange.count);

  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 750), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: budget,
  });
  assert.equal(far.stats.covered, hierarchy.treeCount);
  assert.equal(far.stats.rangeBudgetFallback, true);
  assertWithinBudget(far);
  assert.ok(far.highRanges.some(r => r.firstIndex === forest.grassRange.start));
  // Gapped root simplified cannot fit; canonical high uses exact tree+grass runs only.
  assert.deepEqual([...far.levels.entries()], [[0, 'high']]);
  assert.equal(far.stats.simplifiedRuns, 0);
  assert.equal(far.stats.highRuns, 2);
  assert.equal(far.highRanges.reduce((n, r) => n + r.indexCount, 0),
    hierarchy.treeCount * 3 + forest.grassRange.count);

  const inbound = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 500), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: budget, previous: far,
  });
  assert.equal(inbound.stats.covered, hierarchy.treeCount);
  assertWithinBudget(inbound);
  assert.ok(inbound.highRanges.some(r => r.firstIndex === forest.grassRange.start));

  const again = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 500), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: budget, previous: inbound,
  });
  assert.equal(again.stats.rangeBudgetFallback, inbound.stats.rangeBudgetFallback);
  assert.equal(again.stats.totalRuns, inbound.stats.totalRuns);
  assert.deepEqual([...again.levels.entries()].sort((a, b) => a[0] - b[0]),
    [...inbound.levels.entries()].sort((a, b) => a[0] - b[0]));
  assertWithinBudget(again);

  const recovered = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 3), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: budget, previous: far,
  });
  assert.equal(recovered.stats.rangeBudgetFallback, false);
  assert.ok(recovered.levels.size >= 1);
  assertWithinBudget(recovered);

  assert.throws(() => selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 500), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: 0,
  }), /Bounded forest LOD range command budget/);
  assert.throws(() => selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 500), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: FOREST_LOD_MAX_RANGES + 1,
  }), /Bounded forest LOD range command budget/);
  assert.throws(() => selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 500), viewProjection: vp, width: 1280, height: 720, maxPixelError: 1,
    maxRanges: 1,
  }), /Forest LOD selected range budget exceeded/);
});

test('shadow helper never substitutes camera-visible LOD ranges for casters', () => {
  const ground = {}, mesh = {};
  assert.deepEqual(forestLodShadowMeshes([ground, mesh]), [ground, mesh]);
  assert.throws(() => forestLodShadowMeshes([]), /caster/);
});

test('opt-in authored forest publishes certified simplified and selectable voxel bricks', () => {
  const apis = loadApis();
  const scene = createForestScene({
    apis, maxSpheres: 32, playerIndex: 0, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3, playerCollisionRadius: .36, playerGroundOffset: .89, sceneSeed: 42,
    includeLodRepresentations: true,
  });
  const { forest } = scene;
  assert.equal(forest.mesh.indices.length / 3, 79632);
  assert.ok(forest.simplified.indices.length > 0);
  assert.ok(forest.simplified.indices.every(i => i < forest.mesh.positions.length / 3));
  assert.equal(forest.trees.every(t => t.simplified?.errorCertified === true), true);
  const hierarchy = buildForestLodHierarchy({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
  });
  assert.equal(hierarchy.treeCount, forest.trees.length);
  assert.equal(hierarchy.enabledDefault, false);
  assert.deepEqual(hierarchy.openStages, FOREST_LOD_OPEN_STAGES);
  const atlas = buildForestVoxelBrickAtlas(hierarchy, {
    trees: forest.trees, mesh: forest.mesh, cellSizeMeters: FOREST_LOD_VOXEL_CELL_METERS,
  });
  assert.ok(atlas.stats.certifiedNodes >= 1);
  for (const record of atlas.byNodeId.values()) {
    if (!record.errorCertified) continue;
    assert.equal(record.occupancy, FOREST_LOD_VOXEL_OCCUPANCY);
    assert.equal(record.cellSizeMeters, FOREST_LOD_VOXEL_CELL_METERS);
  }
  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 20, 20000), viewProjection: identity(), width: 1280, height: 720, maxPixelError: 8,
    voxelBricks: atlas.byNodeId,
  });
  assert.equal(far.stats.covered, forest.trees.length);
  assert.ok(far.stats.voxelNodes >= 1 || far.simplifiedRanges.length >= 1);
  assert.ok(far.highRanges.some(r => r.firstIndex === forest.grassRange.start));
  const near = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 2, 8), viewProjection: identity(), width: 1280, height: 720, maxPixelError: 1,
    voxelBricks: atlas.byNodeId,
  });
  assert.equal(near.stats.covered, forest.trees.length);
  assert.equal(near.simplifiedRanges.length, 0);
  assert.equal(near.voxelRanges.length, 0);
});

test('seed42 632x352 70deg out-and-back selects 2m SAT voxels under 32-cap without losing trees/grass', () => {
  assert.equal(FOREST_LOD_ENABLED_DEFAULT, false);
  const apis = loadApis();
  const scene = createForestScene({
    apis, maxSpheres: 32, playerIndex: 0, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3, playerCollisionRadius: .36, playerGroundOffset: .89, sceneSeed: 42,
    includeLodRepresentations: true,
  });
  const { forest } = scene;
  assert.equal(forest.trees.length, 1088);
  const hierarchy = buildForestLodHierarchy({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
  });
  // Default atlas budgets only — no enlarged triangle atlas for this witness.
  const atlas = buildForestVoxelBrickAtlas(hierarchy, {
    trees: forest.trees, mesh: forest.mesh, cellSizeMeters: FOREST_LOD_VOXEL_CELL_METERS,
  });
  assert.ok(atlas.stats.certifiedNodes >= 1);
  for (const record of atlas.byNodeId.values()) {
    if (!record.errorCertified) continue;
    assert.equal(record.cellSizeMeters, 2);
    assert.equal(record.occupancy, FOREST_LOD_VOXEL_OCCUPANCY);
  }
  const width = 632, height = 352;
  const distances = [500, 750, 1000, 5000, 1000, 750, 500];
  let previous = null;
  let sawVoxel = false;
  let sawFallback = false;
  for (const d of distances) {
    const selected = selectForestLodRanges(hierarchy, {
      model: translateModel(0, -d, 0),
      viewProjection: nadirViewProjection(width, height, 70, d),
      width, height, maxPixelError: 2, maxRanges: FOREST_LOD_HOST_MAX_RANGES,
      voxelBricks: atlas.byNodeId, previous,
    });
    assert.equal(selected.stats.covered, forest.trees.length, `trees lost at ${d}m`);
    assert.ok(selected.stats.totalRuns <= FOREST_LOD_HOST_MAX_RANGES, `range cap at ${d}m`);
    // Grass may merge into a contiguous high run; require full grass span coverage.
    const grassEnd = forest.grassRange.start + forest.grassRange.count;
    assert.ok(selected.highRanges.some(r => r.firstIndex <= forest.grassRange.start
      && r.firstIndex + r.indexCount >= grassEnd), `grass lost at ${d}m`);
    for (const range of selected.voxelRanges) {
      assert.ok([...atlas.byNodeId.values()].some(b => b.errorCertified
        && b.occupancy === FOREST_LOD_VOXEL_OCCUPANCY
        && b.cellSizeMeters === 2
        && b.ranges.some(r => r.firstIndex === range.firstIndex && r.indexCount === range.indexCount)));
    }
    if (selected.stats.voxelRuns >= 1) sawVoxel = true;
    if (selected.stats.rangeBudgetFallback) {
      sawFallback = true;
      assert.equal(selected.levels.size, 1);
      assert.equal(selected.levels.get(hierarchy.root.id) !== undefined, true);
    }
    previous = selected;
  }
  assert.equal(sawVoxel, true, 'trajectory must select actual 2 m SAT voxel ranges');
  assert.equal(sawFallback, true, '750 m overflow must use single-root fallback');
});

function selectionFingerprint(selected) {
  const levels = [...selected.levels.entries()].sort((a, b) => a[0] - b[0]);
  return JSON.stringify({
    high: selected.highRanges,
    simplified: selected.simplifiedRanges,
    voxel: selected.voxelRanges,
    aggregate: selected.aggregateRanges,
    levels,
    stats: selected.stats,
  });
}

test('prepared certificate validates once and rejects stale atlas identity', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
  });
  const bricks = new Map();
  const prepared = prepareForestLodGeometryCertificate(hierarchy, { voxelBricks: bricks });
  assert.equal(prepared.version, FOREST_LOD_PREPARED_VERSION);
  assert.equal(isForestLodPreparedCertificate(prepared, hierarchy, { voxelBricks: bricks }), true);
  assert.equal(isForestLodPreparedCertificate(prepared, hierarchy, { voxelBricks: new Map() }), false);
  assert.equal(isForestLodPreparedCertificate({...prepared}, hierarchy, { voxelBricks: bricks }), false);
  assert.equal(prepared.nodes, undefined);
  assert.throws(
    () => selectForestLodRanges(hierarchy, {
      model: identity(), viewProjection: identity(), width: 64, height: 64,
      voxelBricks: new Map(), prepared, selectorPath: 'prepared',
    }),
    /prepared-geometry-v1 certificate required/i,
  );
  assert.throws(() => prepareForestLodGeometryCertificate(null), /hierarchy required/i);
  assert.throws(
    () => prepareForestLodGeometryCertificate({ version: 'nope', root: {}, treeCount: 1 }),
    /hierarchy required/i,
  );
});

test('prepared vs reference A/B matches tiers/ranges across near/far/overflow/hysteresis', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy({
    trees: forest.trees, mesh: forest.mesh, grassRange: forest.grassRange,
  });
  const atlas = buildForestVoxelBrickAtlas(hierarchy, {
    trees: forest.trees, mesh: forest.mesh, cellSizeMeters: FOREST_LOD_VOXEL_CELL_METERS,
  });
  const prepared = prepareForestLodGeometryCertificate(hierarchy, {
    voxelBricks: atlas.byNodeId,
  });
  const snapshotView={model:translateModel(0,0,80000),viewProjection:identity(),width:640,height:360,maxPixelError:8};
  const entry={errorCertified:true,errorBoundMeters:0,ranges:[{firstIndex:0,indexCount:3}]};
  const mutableAtlas=new Map([[hierarchy.root.id,entry]]);
  const token=prepareForestLodGeometryCertificate(hierarchy,{aggregateProxies:mutableAtlas});
  const selectSnapshot=(prepared=token)=>selectForestLodRanges(hierarchy,{...snapshotView,aggregateProxies:mutableAtlas,prepared,selectorPath:'prepared'});
  const beforeMutation=selectSnapshot();
  assert.equal(beforeMutation.aggregateRanges.length,1);
  entry.ranges[0].indexCount=6;
  assert.deepEqual(selectSnapshot(),beforeMutation);
  mutableAtlas.clear();
  assert.deepEqual(selectSnapshot(),beforeMutation);
  assert.equal(selectSnapshot(prepareForestLodGeometryCertificate(hierarchy,{aggregateProxies:mutableAtlas})).aggregateRanges.length,0);
  const views = [
    { model: translateModel(0, 2, 8), viewProjection: identity(), width: 1280, height: 720, maxPixelError: 1 },
    {
      model: translateModel(0, -750, 0),
      viewProjection: nadirViewProjection(632, 352, 70, 750),
      width: 632, height: 352, maxPixelError: 2, maxRanges: FOREST_LOD_HOST_MAX_RANGES,
    },
    {
      model: translateModel(0, -5000, 0),
      viewProjection: nadirViewProjection(632, 352, 70, 5000),
      width: 632, height: 352, maxPixelError: 2, maxRanges: FOREST_LOD_HOST_MAX_RANGES,
    },
  ];
  let previousRef = null;
  let previousPrep = null;
  for (const view of views) {
    const reference = selectForestLodRanges(hierarchy, {
      ...view, voxelBricks: atlas.byNodeId, previous: previousRef, selectorPath: 'reference',
    });
    const preparedSel = selectForestLodRanges(hierarchy, {
      ...view, voxelBricks: atlas.byNodeId, previous: previousPrep, prepared, selectorPath: 'prepared',
    });
    assert.equal(selectionFingerprint(preparedSel), selectionFingerprint(reference));
    previousRef = reference;
    previousPrep = preparedSel;
  }
});
