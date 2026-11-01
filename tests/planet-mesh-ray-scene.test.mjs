import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshRayScene as create } from '../engine/terrain/planet-mesh-ray-scene.mjs';
import { createPlanetMeshCover } from '../engine/terrain/planet-mesh-cover.mjs';
import { createPlanetMeshRayPacket } from '../engine/terrain/planet-mesh-ray-packet.mjs';

const axes = ['x', 'y', 'z'];
function cover() {
  return createPlanetMeshCover({ generation: 'ray-scene-cover', radius: 6371000, cells: 2,
    refine: [{ face: 'pz', level: 1, x: 0, y: 0 }],
    relief: { verticalCrs: 3855, sampleHeight() { return 123.125; } } });
}
function small() {
  return { generation: 'small', radius: 6371000, meshes: [{ generation: 'small',
    anchor: { x: 2 ** 24 + .25, y: -(2 ** 24) - .5, z: 6371000.125 },
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) }] };
}
function checkTree(scene, frame, packets) {
  assert.ok(Object.isFrozen(frame));
  assert.equal(frame.generation, scene.generation);
  assert.equal(frame.nodeCount, scene.chunkCount * 2 - 1);
  assert.equal(frame.tlas.length, frame.nodeCount * 8);
  assert.equal(frame.descriptors.length, scene.chunkCount * 8);
  assert.ok(frame.tlas.every(Number.isFinite));
  assert.ok(frame.descriptors.every(Number.isFinite));
  const leaves = [];
  function visit(node) {
    const at = node * 8, data = frame.tlas, escape = data[at + 3], chunk = data[at + 7];
    assert.ok(Number.isInteger(escape) && escape > node && escape <= frame.nodeCount);
    if (chunk >= 0) {
      assert.ok(Number.isInteger(chunk) && chunk < scene.chunkCount);
      assert.equal(escape, node + 1);
      leaves.push(chunk);
      const packet = packets[chunk];
      for (let k = 0; k < 3; k++) {
        const offset = frame.descriptors[chunk * 8 + k];
        assert.ok(data[at + k] <= offset + packet.data[k], 'leaf encloses REAL offsetF32 + root lo');
        assert.ok(data[at + 4 + k] >= offset + packet.data[4 + k], 'leaf encloses REAL offsetF32 + root hi');
      }
    } else {
      assert.equal(chunk, -1);
      const left = node + 1, right = data[left * 8 + 3];
      assert.equal(visit(left), right);
      assert.equal(visit(right), escape);
      for (const child of [left, right]) for (let k = 0; k < 3; k++) {
        assert.ok(data[at + k] <= data[child * 8 + k]);
        assert.ok(data[at + 4 + k] >= data[child * 8 + 4 + k]);
      }
    }
    return escape;
  }
  assert.equal(visit(0), frame.nodeCount);
  assert.deepEqual(leaves.sort((a, b) => a - b), Array.from({ length: scene.chunkCount }, (_, i) => i));
}

test('camera translations refit a stable topology and keep old frame arrays detached', () => {
  const input = cover(), packets = input.meshes.map(createPlanetMeshRayPacket), scene = create(input);
  const first = scene.frame({ x: 1e7, y: -2e7, z: 3e7 }), saved = first.tlas.slice();
  const topology = frame => Array.from({ length: frame.nodeCount }, (_, i) => [frame.tlas[i * 8 + 3], frame.tlas[i * 8 + 7]]);
  for (const camera of [{ x: 0, y: 0, z: 6372000 }, { x: -2e7, y: 1e7, z: 0 }, { x: 1e12, y: -1e12, z: 1e12 }]) {
    const frame = scene.frame(camera);
    assert.deepEqual(topology(frame), topology(first));
    checkTree(scene, frame, packets);
    assert.notEqual(frame.tlas.buffer, first.tlas.buffer);
    assert.notEqual(frame.descriptors.buffer, first.descriptors.buffer);
  }
  assert.deepEqual(first.tlas, saved);
});

test('actual synthetic cover concatenates exact BLAS bytes and uses global triangle bases', () => {
  const input = cover(), packets = input.meshes.map(createPlanetMeshRayPacket), scene = create(input);
  assert.ok(Object.isFrozen(scene));
  assert.equal(scene.generation, input.generation);
  assert.equal(scene.chunkCount, input.meshes.length);
  const camera = { x: 13.125, y: -29.25, z: 6371200.375 }, frame = scene.frame(camera);
  let cursor = 0;
  for (const [i, packet] of packets.entries()) {
    assert.deepEqual(scene.data.subarray(cursor, cursor + packet.data.length), packet.data);
    assert.deepEqual(Array.from(frame.descriptors.subarray(i * 8, i * 8 + 8)), [
      ...axes.map(axis => Math.fround(packet.anchor[axis] - camera[axis])),
      packet.nodeCount, cursor + packet.triangleOffset, 0, 0, 0,
    ]);
    cursor += packet.data.length;
  }
  assert.equal(scene.data.length, cursor);
  checkTree(scene, frame, packets);
});

test('f64 camera minus body center precedes offset rounding, including translated 1e12 coordinates', () => {
  const input = cover(), scene = create(input), packets = input.meshes.map(createPlanetMeshRayPacket);
  const cameraBody = { x: .125, y: -.25, z: 6371123.375 };
  const untranslated = scene.frame(cameraBody);
  const center = { x: 1e12, y: -1e12, z: 1e12 };
  const camera = Object.fromEntries(axes.map(axis => [axis, center[axis] + cameraBody[axis]]));
  const translated = scene.frame(camera, center);
  assert.deepEqual(translated.descriptors, untranslated.descriptors);
  assert.deepEqual(translated.tlas, untranslated.tlas);
  checkTree(scene, translated, packets);
  checkTree(scene, scene.frame({ x: 1e20, y: -1e20, z: 1e20 }), packets);
});

test('outward float32 steps enclose extrema where constant 1e-4 padding or nearest rounding disappears', () => {
  const input = small(), packet = createPlanetMeshRayPacket(input.meshes[0]), scene = create(input);
  const frame = scene.frame({ x: 0, y: 0, z: 0 });
  const exactLo = frame.descriptors[0] + packet.data[0];
  assert.ok(Math.fround(exactLo) > exactLo, 'ordinary rounded lower sum is an inward bound');
  assert.ok(frame.tlas[0] < Math.fround(exactLo), 'representable outward step survives large-coordinate quantization');
  checkTree(scene, frame, [packet]);
  const subnormal = { ...input, meshes: [{ ...input.meshes[0], anchor: { x: 0, y: 0, z: 0 } }] };
  const zeroScene = create(subnormal);
  checkTree(zeroScene, zeroScene.frame({ x: 0, y: 0, z: 0 }), [createPlanetMeshRayPacket(subnormal.meshes[0])]);
});

test('private snapshots survive cover mutations, public packet mutations and old frame mutations', () => {
  const input = structuredClone(cover()), before = structuredClone(input), scene = create(input);
  assert.deepEqual(input, before);
  const camera = { x: .125, y: .25, z: 6372000.5 }, saved = scene.frame(camera);
  const expectedData = scene.data.slice(), expectedFrame = structuredClone(saved);
  input.generation = 'changed';
  for (const mesh of input.meshes) {
    mesh.anchor.x = NaN; mesh.positions.fill(NaN); mesh.indices.fill(0); mesh.generation = 'changed';
  }
  input.meshes.length = 0;
  assert.deepEqual(scene.data, expectedData);
  assert.deepEqual(scene.frame(camera), expectedFrame);
  scene.data.fill(NaN); saved.descriptors.fill(NaN); saved.tlas.fill(NaN);
  assert.deepEqual(scene.frame(camera), expectedFrame, 'frame uses private root/anchor snapshot only');
});

test('packet and f32 index budgets fail closed, keeping the existing per-mesh triangle limit', () => {
  const input = small(), bytes = create(input).data.byteLength;
  assert.equal(create(input, { maxPacketBytes: bytes }).data.byteLength, bytes);
  assert.throws(() => create(input, { maxPacketBytes: bytes - 1 }), /budget/);
  for (const maxPacketBytes of [0, -1, .5, NaN, Infinity, '1024', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => create(input, { maxPacketBytes }), /budget/);
  }
  const oversized = { ...input.meshes[0], indices: new Uint32Array(131073 * 3) };
  assert.throws(() => create({ ...input, meshes: [oversized] }), /per-mesh triangle budget/);
  const repeated = { ...input.meshes[0], indices: new Uint32Array(129 * 3) };
  for (let i = 0; i < repeated.indices.length; i += 3) repeated.indices.set([0, 1, 2], i);
  assert.throws(() => create({ ...input, meshes: new Array(4096).fill(repeated) },
    { maxPacketBytes: Number.MAX_SAFE_INTEGER }), /f32 index limit/);
});

test('generation, radius, chunk schema, finite geometry and indices reject malformed scenes', () => {
  assert.throws(() => create(), /generation/);
  for (const mutate of [
    c => c.generation = '', c => c.generation = 'bad\n', c => c.radius = 0, c => c.radius = Infinity,
    c => c.meshes = [], c => c.meshes = {}, c => c.meshes = new Array(4097), c => c.meshes = new Array(1),
    c => c.meshes[0].generation = 'other', c => c.meshes[0].anchor.z = NaN,
    c => c.meshes[0].positions = new Float64Array(9), c => c.meshes[0].positions = new Float32Array(4),
    c => c.meshes[0].positions[0] = NaN, c => c.meshes[0].positions.fill(0),
    c => c.meshes[0].indices = new Uint16Array([0, 1, 2]), c => c.meshes[0].indices = new Uint32Array([0, 1]),
    c => c.meshes[0].indices[0] = 99,
  ]) {
    const c = small(); mutate(c); assert.throws(() => create(c));
  }
  if (typeof SharedArrayBuffer !== 'undefined') {
    for (const field of ['positions', 'indices']) {
      const c = small(), original = c.meshes[0][field];
      c.meshes[0][field] = new original.constructor(new SharedArrayBuffer(original.byteLength));
      c.meshes[0][field].set(original);
      assert.throws(() => create(c), /storage/);
    }
  }
});

test('invalid cameras and finite-to-f32 overflow fail atomically without poisoning later frames', () => {
  const scene = create(small()), camera = { x: 0, y: 0, z: 0 }, before = scene.frame(camera);
  for (const bad of [null, {}, { x: NaN, y: 0, z: 0 }, { x: '0', y: 0, z: 0 }]) {
    assert.throws(() => scene.frame(bad), /finite camera/);
    assert.throws(() => scene.frame(camera, bad), /finite body center/);
  }
  assert.throws(() => scene.frame({ x: Number.MAX_VALUE, y: 0, z: 0 },
    { x: -Number.MAX_VALUE, y: 0, z: 0 }), /subtraction overflow/);
  assert.throws(() => scene.frame({ x: 1e100, y: 0, z: 0 }), /offset overflow/);
  const max = new Float32Array(new Uint32Array([0x7f7fffff]).buffer)[0];
  assert.throws(() => scene.frame({ x: -max, y: 0, z: 0 }), /bounds overflow/);
  assert.deepEqual(scene.frame(camera), before);
});
