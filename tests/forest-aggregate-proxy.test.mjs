import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import {
  FOREST_LOD_ENABLED_DEFAULT, FOREST_LOD_OPEN_STAGES, FOREST_LOD_REPRESENTATIONS,
  FOREST_LOD_QA_VARIANTS, buildForestLodHierarchy, selectForestLodRanges,
  forestLodShadowMeshes, isForestLodEnabled, resolveForestLodQa,
} from '../engine/render/forest-lod.mjs';
import {
  FOREST_AGGREGATE_PROXY_VERSION, buildForestAggregateProxy, buildForestAggregateProxyAtlas,
} from '../engine/render/forest-aggregate-proxy.mjs';
import { createStaticWorldLayer } from '../engine/render/static-world-layer.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const translateModel = (x, y, z) => {
  const m = identity(); m[12] = x; m[13] = y; m[14] = z; return m;
};

function syntheticForest() {
  const positions = new Float32Array([
    0, 0, 0, 1, 0, 0, .5, 2, 0,
    4, 0, 0, 5, 0, 0, 4.5, 2, 0,
    20, 0, 0, 21, 0, 0, 20.5, 2, 0,
  ]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const trees = [
    { east: 0, north: 0, height: 2, radius: .2, groundHeight: 0, indexStart: 0, indexCount: 3,
      simplified: { firstIndex: 0, indexCount: 3, errorBoundMeters: .25, errorCertified: true } },
    { east: 4, north: 0, height: 2, radius: .2, groundHeight: 0, indexStart: 3, indexCount: 3,
      simplified: { firstIndex: 3, indexCount: 3, errorBoundMeters: .25, errorCertified: true } },
    { east: 20, north: 0, height: 2, radius: .2, groundHeight: 0, indexStart: 6, indexCount: 3,
      simplified: { firstIndex: 6, indexCount: 3, errorBoundMeters: .25, errorCertified: true } },
  ];
  return {
    mesh: { positions, indices },
    simplified: { indices: new Uint32Array(indices) },
    trees,
    grassRange: { start: 9, count: 0 },
  };
}

function loadApis() {
  const scope = { window: {}, Math: Object.assign(Object.create(Math), { random() { throw Error('Unseeded forest randomness'); } }) };
  for (const name of ['world', 'scene', 'terrain/runtime-patch'])
    vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
  return scope.window;
}

test('aggregate stage closed; LOD remains OFF by default with aggregate representation listed', () => {
  assert.equal(FOREST_LOD_ENABLED_DEFAULT, false);
  assert.equal(isForestLodEnabled({}), false);
  assert.deepEqual(FOREST_LOD_OPEN_STAGES, []);
  assert.deepEqual(FOREST_LOD_REPRESENTATIONS, ['high', 'simplified', 'voxel', 'aggregate']);
  assert.equal(FOREST_AGGREGATE_PROXY_VERSION, 'forest-aggregate-proxy-v1');
});

test('authored-coverage chunks retain holes and are not opaque full AABB', () => {
  const forest = syntheticForest();
  const proxy = buildForestAggregateProxy({
    trees: forest.trees, treeIndices: [0, 1, 2], chunkMeters: 8,
  });
  assert.equal(proxy.ok, true);
  assert.equal(proxy.errorCertified, true);
  assert.ok(Number.isFinite(proxy.errorBoundMeters) && proxy.errorBoundMeters >= 0);
  assert.equal(proxy.chunkCount, 2, 'far tree in separate chunk; middle empty cell omitted');
  const spanX = proxy.bounds.max[0] - proxy.bounds.min[0];
  const fullAabbSpan = 20.2 - (-.2);
  assert.ok(spanX < fullAabbSpan || proxy.chunkCount >= 2);
  // Two occupied chunks => 24 tris; a solid AABB fill would not emit discrete chunk boxes.
  assert.equal(proxy.mesh.indices.length / 3, 24);
});

test('deterministic selection: screen gates, no child traversal, exclusive coverage', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy({ ...forest, maxLeafTrees: 1 });
  assert.equal(hierarchy.root.kind, 'split');
  const atlas = buildForestAggregateProxyAtlas(hierarchy, { trees: forest.trees, chunkMeters: 8 });
  assert.ok(atlas.stats.certifiedNodes >= 1);
  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 50000), viewProjection: identity(), width: 640, height: 360,
    maxPixelError: 8, enterPixels: 2, exitPixels: 16, aggregateProxies: atlas.byNodeId,
  });
  assert.equal(far.stats.covered, 3);
  assert.ok(far.stats.aggregateNodes >= 1);
  assert.equal(far.voxelRanges.length, 0);
  assert.equal(far.simplifiedRanges.length, 0);
  assert.equal(far.highRanges.filter(r => r.firstIndex < 9).length, 0);
  // Selected aggregate ancestors must not also list child aggregate levels as draws —
  // coverage is once-only and child decide() is skipped.
  const aggregateTreeCover = [...far.levels.entries()]
    .filter(([, level]) => level === 'aggregate')
    .reduce((n, [id]) => {
      const node = (function find(node) {
        if (node.id === id) return node;
        for (const child of node.children ?? []) {
          const hit = find(child);
          if (hit) return hit;
        }
        return null;
      })(hierarchy.root);
      return n + (node?.treeIndices.length ?? 0);
    }, 0);
  assert.equal(aggregateTreeCover, 3);

  const missing = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 50000), viewProjection: identity(), width: 640, height: 360,
    maxPixelError: 8, enterPixels: 2, exitPixels: 16, aggregateProxies: null,
  });
  assert.equal(missing.aggregateRanges.length, 0);
  assert.ok(missing.simplifiedRanges.length >= 1, 'missing aggregate fails closed to simplified');
});

test('aggregate hysteresis and budget fail-closed keep caster list invariant', () => {
  const forest = syntheticForest();
  const hierarchy = buildForestLodHierarchy(forest);
  const atlas = buildForestAggregateProxyAtlas(hierarchy, { trees: forest.trees, chunkMeters: 8 });
  const vp = identity();
  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 80000), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 8, enterPixels: 1, exitPixels: 20, aggregateProxies: atlas.byNodeId,
  });
  assert.ok(far.stats.aggregateNodes >= 1);
  const edge = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 5000), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 8, enterPixels: 1, exitPixels: 20, previous: far, aggregateProxies: atlas.byNodeId,
  });
  assert.ok(edge.stats.aggregateNodes >= 1, 'prior aggregate retained inside exit band');
  const overBudget = buildForestAggregateProxyAtlas(hierarchy, {
    trees: forest.trees, chunkMeters: 8, maxAtlasTriangles: 1,
  });
  assert.equal(overBudget.stats.certifiedNodes, 0);
  const fallback = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 0, 80000), viewProjection: vp, width: 640, height: 360,
    maxPixelError: 8, enterPixels: 1, exitPixels: 20, aggregateProxies: overBudget.byNodeId,
  });
  assert.equal(fallback.aggregateRanges.length, 0);
  assert.ok(fallback.simplifiedRanges.length >= 1);
  const ground = {}, mesh = {};
  assert.deepEqual(forestLodShadowMeshes([ground, mesh]), [ground, mesh]);
});

test('loopback Forest QA selector default-off with default and tierCap variants', () => {
  assert.equal(resolveForestLodQa({ hostname: 'example.com', search: '?forestLod=default' }).enabled, false);
  assert.equal(resolveForestLodQa({ hostname: 'localhost', search: '' }).enabled, false);
  assert.equal(resolveForestLodQa({ hostname: 'localhost', search: '?forestLod=nope' }).enabled, false);
  const def = resolveForestLodQa({ hostname: '127.0.0.1', search: '?forestLod=default' });
  assert.equal(def.enabled, true);
  assert.equal(def.includeLodRepresentations, true);
  assert.equal(def.forestLod.enabled, true);
  assert.equal(def.variant, 'default');
  assert.deepEqual(def.forestLod.maxPixelError, FOREST_LOD_QA_VARIANTS.default.maxPixelError);
  const cap = resolveForestLodQa({ hostname: '[::1]', search: '?forestLod=tierCap' });
  assert.equal(cap.enabled, true);
  assert.equal(cap.variant, 'tierCap');
  assert.equal(cap.forestLod.voxelMaxAtlasTriangles, FOREST_LOD_QA_VARIANTS.tierCap.voxelMaxAtlasTriangles);
  assert.equal(cap.forestLod.aggregateMaxAtlasTriangles, FOREST_LOD_QA_VARIANTS.tierCap.aggregateMaxAtlasTriangles);
});

test('seed-42 aggregate atlas reports bytes/triangles; startup path stays opt-in', () => {
  const apis = loadApis();
  const off = createForestScene({
    apis, maxSpheres: 32, playerIndex: 0, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3, playerCollisionRadius: .36, playerGroundOffset: .89, sceneSeed: 42,
  });
  assert.equal(off.forest.simplified, null);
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
  const atlas = buildForestAggregateProxyAtlas(hierarchy, { trees: forest.trees, chunkMeters: 16 });
  assert.ok(atlas.stats.certifiedNodes >= 1);
  assert.ok(atlas.stats.atlasTriangles > 0);
  assert.ok(atlas.stats.atlasBytes > 0);
  assert.equal(atlas.stats.memoryClaim, 'none-eager-voxel-residency-unchanged');
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({
    seed: 42,
    trees: forest.trees.length,
    highTreeTriangles: 69632,
    simplifiedTriangles: forest.simplified.indices.length / 3,
    aggregateAtlasTriangles: atlas.stats.atlasTriangles,
    aggregateAtlasBytes: atlas.stats.atlasBytes,
    aggregateCertifiedNodes: atlas.stats.certifiedNodes,
    aggregateRejectedNodes: atlas.stats.rejectedNodes,
  }));
  const far = selectForestLodRanges(hierarchy, {
    model: translateModel(0, 20, 80000), viewProjection: identity(), width: 1280, height: 720,
    maxPixelError: 16, aggregateProxies: atlas.byNodeId,
  });
  assert.equal(far.stats.covered, forest.trees.length);
  assert.ok(far.stats.aggregateNodes >= 1 || far.simplifiedRanges.length >= 1);
  const highMesh = {}, aggregateMesh = {};
  const layer = createStaticWorldLayer({
    meshes: [{}, highMesh, aggregateMesh],
    meshClusters: [null, null, null],
    anchor: [0, 0, 0],
    axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    makeViewProjection: identity,
    meshLod: {
      hierarchy, meshIndex: 1, enabled: true, maxPixelError: 16,
      aggregateMeshIndex: 2, aggregateProxies: atlas.byNodeId,
    },
  });
  const capture = layer.captureFrame();
  const draws = capture.createForView({
    viewId: 'mono', renderOrigin: { x: 0, y: 0, z: 80000 }, camPos: { x: 0, y: 0, z: 0 },
  }, { renderWidth: 640, renderHeight: 360, fov: 60, sunDir: { x: 0, y: 1, z: 0 }, sunIntensity: 1, enableSun: true });
  const aggregateDraw = draws.find(d => d.mesh === aggregateMesh);
  const highDraw = draws.find(d => d.mesh === highMesh);
  if (far.stats.aggregateNodes >= 1) {
    assert.ok(aggregateDraw, 'aggregate mesh drawn when aggregate nodes selected');
    assert.ok(aggregateDraw.indexRanges.length >= 1);
    const highTreeIndices = (highDraw?.indexRanges ?? [])
      .filter(r => r.firstIndex < forest.grassRange.start)
      .reduce((n, r) => n + r.indexCount, 0);
    assert.equal(highTreeIndices, 0, 'aggregate replace stops per-tree high draws');
  }
  capture.discard();
  layer.dispose();
});
