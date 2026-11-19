import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { packRigidVertices } from '../rhi/rigid-surface-pass.mjs';
import { createForestScene } from '../engine/game/forest-scene.mjs';
import { createForestDistanceLodSelector } from '../engine/render/forest-distance-lod.mjs';
import {
  FOREST_DISTANCE_PROXY_REPR as REPR,
  assertForestDistanceProxyMeshContract,
  buildFarHullPiece,
  buildMiddleCoarsePiece,
  buildNearCanonicalPiece,
  createForestDistanceProxyMeshBuilder,
} from '../engine/render/forest-distance-proxy-mesh.mjs';

/** 8-sided / 3-segment trunk (~64 tris) mirroring authored forest density. */
function boxTree({ id, east, north, height = 36, radius = 0.4, groundHeight = 0 }) {
  const positions = [], normals = [], uvs = [], indices = [];
  const sides = 8;
  const ringDefs = [
    { y: 0, r: radius },
    { y: height * 0.48, r: radius * 0.5 },
    { y: height, r: radius * 0.18 },
  ];
  const ringsVerts = ringDefs.map((ring, ri) => {
    const verts = [];
    for (let i = 0; i <= sides; i++) {
      const a = (i % sides) / sides * Math.PI * 2;
      const p = [east + ring.r * Math.cos(a), groundHeight + ring.y, -north + ring.r * Math.sin(a)];
      const n = [Math.cos(a), 0.05, Math.sin(a)];
      const len = Math.hypot(...n);
      const idx = positions.length / 3;
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0] / len, n[1] / len, n[2] / len);
      uvs.push(i / sides, ring.y / 4);
      verts.push(idx);
    }
    void ri;
    return verts;
  });
  for (let r = 0; r < ringsVerts.length - 1; r++) {
    const bottom = ringsVerts[r], top = ringsVerts[r + 1];
    for (let i = 0; i < sides; i++) {
      indices.push(bottom[i], top[i], bottom[i + 1], bottom[i + 1], top[i], top[i + 1]);
    }
  }
  for (const [ringVerts, ring, sign] of [[ringsVerts[0], ringDefs[0], -1], [ringsVerts.at(-1), ringDefs.at(-1), 1]]) {
    const center = positions.length / 3;
    positions.push(east, groundHeight + ring.y, -north);
    normals.push(0, sign, 0);
    uvs.push(0.5, ring.y / 4);
    for (let i = 0; i < sides; i++) {
      if (sign < 0) indices.push(center, ringVerts[i + 1], ringVerts[i]);
      else indices.push(center, ringVerts[i], ringVerts[i + 1]);
    }
  }
  const rings = Object.freeze([
    Object.freeze({ center: Object.freeze([0, 0, 0]), radius }),
    Object.freeze({ center: Object.freeze([0, height * 0.48, 0]), radius: radius * 0.5 }),
    Object.freeze({ center: Object.freeze([0, height, 0]), radius: radius * 0.18 }),
  ]);
  return {
    tree: { id, east, north, height, radius, groundHeight, rings },
    positions, normals, uvs, indices,
  };
}

function synthForest() {
  const chunks = [
    boxTree({ id: 0, east: 0, north: 0 }),
    boxTree({ id: 1, east: 40, north: 0 }),
    boxTree({ id: 2, east: 260, north: 0 }),
    boxTree({ id: 3, east: 264, north: 2 }),
    boxTree({ id: 4, east: 900, north: 0 }),
    boxTree({ id: 5, east: 908, north: 0 }),
  ];
  const positions = [], normals = [], uvs = [], indices = [];
  const trees = [];
  for (const chunk of chunks) {
    const vertexBase = positions.length / 3;
    const indexStart = indices.length;
    positions.push(...chunk.positions);
    normals.push(...chunk.normals);
    uvs.push(...chunk.uvs);
    for (const idx of chunk.indices) indices.push(idx + vertexBase);
    trees.push({
      ...chunk.tree,
      indexStart,
      indexCount: chunk.indices.length,
      parts: Object.freeze([{ kind: 'trunk', start: indexStart, count: chunk.indices.length }]),
    });
  }
  const mesh = {
    name: 'synth-forest',
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    groups: [{ start: 0, count: indices.length, materialIndex: 0 }],
    materials: [{ name: 'forest-palette', color: [1, 1, 1], roughness: 0.9, reflectivity: 0 }],
    bounds: { min: [-1, 0, -1], max: [910, 40, 10] },
    frontFace: 'ccw',
  };
  return { mesh, trees };
}

test('near piece preserves canonical triangle positions and index validity', () => {
  const { mesh, trees } = synthForest();
  const piece = buildNearCanonicalPiece(mesh, trees[0], 0);
  assert.equal(piece.representation, REPR.NEAR_CANONICAL);
  assert.equal(piece.triangleCount, trees[0].indexCount / 3);
  assert.equal(piece.indices.length % 3, 0);
  for (const idx of piece.indices) assert.ok(idx >= 0 && idx < piece.positions.length / 3);
  // First source triangle matches remapped near triangle positions.
  for (let k = 0; k < 3; k++) {
    const src = mesh.indices[trees[0].indexStart + k] * 3;
    const dst = piece.indices[k] * 3;
    assert.deepEqual(
      [...piece.positions.subarray(dst, dst + 3)],
      [...mesh.positions.subarray(src, src + 3)],
    );
  }
  packRigidVertices({
    positions: piece.positions, normals: piece.normals, uvs: piece.uvs, indices: piece.indices,
    materials: mesh.materials, groups: [{ start: 0, count: piece.indices.length, materialIndex: 0 }],
  });
});

test('middle-coarse and far-hull are triangle meshes, not voxels, and stay opaque', () => {
  const tree = synthForest().trees[0];
  const middle = buildMiddleCoarsePiece(tree, 0);
  assert.equal(middle.representation, REPR.MIDDLE_COARSE);
  assert.ok(middle.triangleCount >= 8);
  assert.ok(middle.triangleCount < tree.indexCount / 3);
  assert.notEqual(middle.representation, 'voxel');

  const { mesh, trees } = synthForest();
  const far = buildFarHullPiece(mesh, trees[0], 0);
  assert.equal(far.representation, REPR.FAR_HULL);
  assert.equal(far.triangleCount, 12);
  assert.notEqual(far.representation, 'voxel');
  // Hull contains source AABB.
  const src = buildNearCanonicalPiece(mesh, trees[0], 0).bounds;
  for (let k = 0; k < 3; k++) {
    assert.ok(far.bounds.min[k] <= src.min[k] + 1e-5);
    assert.ok(far.bounds.max[k] >= src.max[k] - 1e-5);
  }
});

test('builder covers every selected tree, validates indices, and reduces triangle cost', () => {
  const { mesh, trees } = synthForest();
  const builder = createForestDistanceProxyMeshBuilder({ mesh, trees });
  const selector = createForestDistanceLodSelector({ trees });
  const selection = selector.select({
    viewId: 'mono', cameraLocal: [0, 2, 0], fovYRadians: Math.PI / 3, renderHeight: 1080,
  });
  assert.ok(selection.near.length >= 1);
  assert.ok(selection.proxy.length >= 1);
  assert.ok(selection.farGroups.length >= 1);

  const assembled = builder.assemble(selection);
  assert.equal(assembled.representations.near, REPR.NEAR_CANONICAL);
  assert.equal(assembled.representations.middle, REPR.MIDDLE_COARSE);
  assert.equal(assembled.representations.far, REPR.FAR_HULL);
  assert.equal(assembled.coverage.coveredCount, trees.length);
  assert.equal(assembled.coverage.missingIds.length, 0);
  assert.equal(
    assembled.coverage.nearIds.length + assembled.coverage.proxyIds.length + assembled.coverage.farIds.length,
    trees.length,
  );

  const contract = assertForestDistanceProxyMeshContract(assembled.combinedMesh, { packRigidVertices });
  assert.equal(contract.triangleCount, assembled.stats.candidateTriangles);
  assert.ok(assembled.stats.nearTriangles === selection.near.reduce((n, u) => {
    const tree = trees.find(t => t.id === u.id);
    return n + tree.indexCount / 3;
  }, 0));
  assert.ok(assembled.stats.middleTriangles < selection.proxy.reduce((n, u) => {
    const tree = trees.find(t => t.id === u.id);
    return n + tree.indexCount / 3;
  }, 0));
  assert.ok(assembled.stats.farTriangles < selection.farGroups.reduce((n, g) => {
    return n + g.memberIds.reduce((m, id) => m + trees.find(t => t.id === id).indexCount / 3, 0);
  }, 0));
  assert.ok(assembled.stats.candidateTriangles < assembled.stats.selectedSourceTriangles);
  assert.ok(assembled.stats.triangleCostRatio > 0 && assembled.stats.triangleCostRatio < 1);

  // Omitting a tree is rejected (no silent invisibility).
  assert.throws(() => builder.assemble({
    near: selection.near.slice(0, 1),
    proxy: [],
    farGroups: [],
  }), /omits trees|refusing invisible/);

  // Re-assemble does not require rebuilding source pieces (same prebuilt near bytes).
  const again = builder.assemble(selection);
  assert.deepEqual(again.nearMesh.positions, assembled.nearMesh.positions);
  assert.deepEqual(again.stats, assembled.stats);
  selector.dispose();
});

test('actual authored forest trees keep near triangles and rigid contract', () => {
  const scope = { window: {} };
  for (const name of ['world', 'scene', 'terrain/runtime-patch']) {
    vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
  }
  const apis = scope.window;
  const { forest } = createForestScene({
    apis, bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 6371000,
    normalize3: apis.EngineWorld.normalize3, sceneSeed: 42,
  });
  const trees = forest.trees.filter((_, i) => i % 200 === 0).slice(0, 6).map((t, id) => ({ ...t, id }));
  assert.ok(trees.length >= 3);
  assert.equal(trees[0].indexCount / 3, 64);
  const authoredBuilder = createForestDistanceProxyMeshBuilder({ mesh: forest.mesh, trees });
  const assembled = authoredBuilder.assemble({
    near: [{ id: 0 }],
    proxy: [{ id: 1 }],
    farGroups: [{
      key: 'far',
      kind: 'impostor',
      memberIds: trees.slice(2).map(t => t.id),
    }],
  });
  assert.equal(assembled.representations.far, REPR.FAR_HULL);
  assert.notEqual(assembled.representations.far, 'voxel');
  const near = assembled.nearMesh;
  assert.equal(near.indices.length, trees[0].indexCount);
  for (let i = 0; i < 3; i++) {
    const src = forest.mesh.indices[trees[0].indexStart + i] * 3;
    const dst = near.indices[i] * 3;
    assert.deepEqual(
      [...near.positions.subarray(dst, dst + 3)],
      [...forest.mesh.positions.subarray(src, src + 3)],
    );
  }
  assertForestDistanceProxyMeshContract(assembled.combinedMesh, { packRigidVertices });
  assert.ok(assembled.stats.candidateTriangles < assembled.stats.selectedSourceTriangles);
  const control = authoredBuilder.canonicalTreeMesh();
  assertForestDistanceProxyMeshContract(control, { packRigidVertices });
  assert.equal(control.triangleCount, trees.reduce((n, t) => n + t.indexCount / 3, 0));
});
