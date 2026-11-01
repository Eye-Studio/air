import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceAlignedPlanetMesh } from '../engine/terrain/source-aligned-planet-mesh.mjs';
import { createPlanetMeshRayPacket } from '../engine/terrain/planet-mesh-ray-packet.mjs';
import {
  createTriangleBvh, getTriangleBvhTopologySnapshot, MAX_TRIANGLE_BVH_TRIS,
} from '../engine/geometry/triangle-bvh.mjs';
import {
  createCharacterShadowBvh, getCharacterShadowTopologySnapshot, MAX_CHARACTER_SHADOW_TRIS,
} from '../engine/character/shadow-bvh.mjs';

const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const bytes = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

function sourceMesh() {
  return createSourceAlignedPlanetMesh({
    grid: {
      horizontalCrs: 4326, verticalCrs: 3855, grid: 'PixelIsPoint',
      width: 3, height: 3, samples: new Float64Array([100, 102, 104, 99, 108, 103, 98, 100, 102]),
      origin: [86.9, 27.99], step: [0.001, -0.001],
    },
    rectangle: { x0: 0, y0: 0, x1: 2, y1: 2 }, radius: 6371000,
    generation: 'ray-packet-source-v1', positionErrorMeters: 0.5, maxLeaves: 1024, maxDepth: 20,
  });
}

function mesh() {
  return {
    generation: 'ray-packet-unit-v1', anchor: { x: 6371000.125, y: -1234567.0625, z: 3456789.03125 },
    positions: new Float32Array([0.125, 0, 0, 1.25, 0, 0, 0, 1.5, 0, 1, 1, 0.25]),
    indices: new Uint32Array([2, 0, 1, 1, 3, 2]),
    sourceCoordinates: new Float64Array([0.1, 0.2, 1.3, 0.4, 0.5, 1.6, 1.7, 1.8]),
  };
}

function assertTriangles(packet, input) {
  assert.equal(packet.triCount, input.indices.length / 3);
  assert.equal(packet.nodeCount, packet.triCount * 2 - 1);
  assert.equal(packet.triangleOffset, packet.nodeCount * 8);
  assert.equal(packet.data.length, packet.triangleOffset + packet.triCount * 16);
  assert.ok(packet.data.every(Number.isFinite));
  for (let t = 0; t < packet.triCount; t++) {
    const offset = packet.triangleOffset + t * 16;
    const ids = input.indices.subarray(t * 3, t * 3 + 3);
    const xyz = Array.from(ids).flatMap(id => Array.from(input.positions.subarray(id * 3, id * 3 + 3)));
    const uv = Array.from(ids).flatMap(id => [
      Math.fround(input.sourceCoordinates?.[id * 2] ?? 0),
      Math.fround(input.sourceCoordinates?.[id * 2 + 1] ?? 0),
    ]);
    assert.deepEqual(Array.from(packet.data.subarray(offset, offset + 9)), xyz, `triangle ${t} xyz/winding`);
    assert.deepEqual(Array.from(packet.data.subarray(offset + 9, offset + 15)), uv, `triangle ${t} attributes`);
    assert.equal(packet.data[offset + 15], 0);
  }
}

test('actual source-aligned mesh cooks to local indexed triangles without changing source attributes', () => {
  const input = sourceMesh();
  const packet = createPlanetMeshRayPacket(input);
  assert.ok(input.indices.length > 3);
  assertTriangles(packet, input);
  assert.equal(packet.generation, input.generation);
  assert.deepEqual(packet.anchor, input.anchor);
  assert.notEqual(packet.anchor, input.anchor);
  assert.ok(Object.isFrozen(packet) && Object.isFrozen(packet.anchor));
});

test('packed xyz, nontrivial attributes and optional zero attributes preserve indexed order', () => {
  const input = mesh();
  assertTriangles(createPlanetMeshRayPacket(input), input);
  delete input.sourceCoordinates;
  assertTriangles(createPlanetMeshRayPacket(input), input);
});

test('translated Earth-scale f64 anchors do not enter or round the local f32 geometry', () => {
  const input = mesh();
  const translated = { ...input, anchor: {
    x: input.anchor.x + 6371000.00390625,
    y: input.anchor.y - 12742000.0078125,
    z: input.anchor.z + 19113000.015625,
  } };
  const a = createPlanetMeshRayPacket(input), b = createPlanetMeshRayPacket(translated);
  assert.deepEqual(bytes(a.data), bytes(b.data));
  assert.deepEqual(b.anchor, translated.anchor);
  assert.notEqual(b.anchor.x, Math.fround(b.anchor.x), 'anchor retains sub-f32 precision');
  for (const [k, axis] of ['x', 'y', 'z'].entries()) {
    const local = input.positions[k];
    const world = b.anchor[axis] + local;
    assert.equal(world - b.anchor[axis], local, 'subtract f64 anchor before f32 ray packing');
  }
  assertTriangles(b, input);
});

test('packet owns its geometry and metadata independently of subsequent mesh mutation', () => {
  const input = mesh(), before = structuredClone(input);
  const packet = createPlanetMeshRayPacket(input), saved = packet.data.slice();
  assert.deepEqual(input, before, 'cook does not mutate caller');
  input.positions.fill(1000);
  input.indices.fill(0);
  input.sourceCoordinates.fill(-999);
  input.anchor.x = 0;
  input.generation = 'changed';
  assert.deepEqual(packet.data, saved);
  assert.deepEqual(packet.anchor, before.anchor);
  assert.equal(packet.generation, before.generation);
  const second = createPlanetMeshRayPacket(before);
  packet.data.fill(0);
  assert.deepEqual(second.data, saved, 'independent packet storage');
});

test('invalid generations, anchors, array schemas, indices and geometry fail closed', () => {
  for (const generation of [undefined, null, '', '  \t', 1, {}]) {
    assert.throws(() => createPlanetMeshRayPacket({ ...mesh(), generation }), /generation/);
  }
  for (const anchor of [undefined, null, {}, { x: 0, y: 0 },
    { x: '1', y: 0, z: 0 }, { x: NaN, y: 0, z: 0 }, { x: 0, y: Infinity, z: 0 }]) {
    assert.throws(() => createPlanetMeshRayPacket({ ...mesh(), anchor }), /anchor/);
  }
  const cases = [
    [o => o.positions = new Float64Array(o.positions), /F32/],
    [o => o.indices = new Uint16Array(o.indices), /U32/],
    [o => o.positions = new Float32Array(), /positions/],
    [o => o.positions = new Float32Array(4), /positions/],
    [o => o.positions[0] = NaN, /non-finite/],
    [o => o.indices = new Uint32Array(), /triangles/],
    [o => o.indices = new Uint32Array([0, 1]), /triangles/],
    [o => o.indices[0] = 99, /out of range/],
    [o => o.indices = new Uint32Array([0, 0, 1]), /degenerate/],
    [o => o.positions.fill(0), /degenerate/],
    [o => { o.positions = new Float32Array([0, 0, 0, 1, 1, 1, 2, 2, 2]);
      o.indices = new Uint32Array([0, 1, 2]); delete o.sourceCoordinates; }, /degenerate/],
    [o => o.sourceCoordinates = new Float32Array(8), /coordinate shape/],
    [o => o.sourceCoordinates = new Float64Array(2), /coordinate shape/],
    [o => o.sourceCoordinates[0] = NaN, /overflow/],
    [o => o.sourceCoordinates[0] = Number.MAX_VALUE, /overflow/],
  ];
  for (const [mutate, error] of cases) {
    const input = mesh(); mutate(input);
    assert.throws(() => createPlanetMeshRayPacket(input), error);
  }
});

test('shared storage is rejected for every mesh payload', { skip: typeof SharedArrayBuffer === 'undefined' }, () => {
  for (const key of ['positions', 'indices', 'sourceCoordinates']) {
    const input = mesh(), original = input[key];
    input[key] = new original.constructor(new SharedArrayBuffer(original.byteLength));
    input[key].set(original);
    assert.throws(() => createPlanetMeshRayPacket(input), /shared buffers|coordinate shape/, key);
  }
});

test('generic and character aliases are byte-identical and share owned topology provenance', () => {
  assert.equal(createCharacterShadowBvh, createTriangleBvh);
  assert.equal(getCharacterShadowTopologySnapshot, getTriangleBvhTopologySnapshot);
  assert.equal(MAX_CHARACTER_SHADOW_TRIS, MAX_TRIANGLE_BVH_TRIS);
  const input = sourceMesh(), uv = Float32Array.from(input.sourceCoordinates);
  const generic = createTriangleBvh(input.positions, input.indices);
  const character = createCharacterShadowBvh(input.positions, input.indices);
  generic.refit(input.positions, uv, identity);
  character.refit(input.positions, uv, identity);
  assert.deepEqual(bytes(generic.data), bytes(character.data));
  assert.deepEqual(bytes(createPlanetMeshRayPacket(input).data), bytes(generic.data));
  const topology = getTriangleBvhTopologySnapshot(generic);
  assert.deepEqual(topology, getCharacterShadowTopologySnapshot(character));
  assert.deepEqual(topology.indices, input.indices);
  assert.equal(topology.vertexCount, input.positions.length / 3);
  const leaves = [];
  for (let n = 0; n < generic.nodeCount; n++) {
    const at = n * 8;
    assert.equal(topology.nodes[at + 3], generic.data[at + 3]);
    assert.equal(topology.nodes[at + 7], generic.data[at + 7]);
    if (topology.nodes[at + 7] >= 0) leaves.push(topology.nodes[at + 7]);
  }
  assert.deepEqual(leaves.sort((a, b) => a - b), Array.from({ length: generic.triCount }, (_, i) => i));
  topology.indices.fill(0); topology.nodes.fill(0);
  input.indices.fill(0);
  assert.deepEqual(getTriangleBvhTopologySnapshot(generic), getCharacterShadowTopologySnapshot(character),
    'snapshots and caller indices cannot mutate owned topology');
  assert.equal(getTriangleBvhTopologySnapshot({ ...generic }), null, 'structural copies cannot forge provenance');
});
