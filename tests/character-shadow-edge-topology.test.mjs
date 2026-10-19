import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createCharacterEdgeTopology, getCharacterEdgeTopologySnapshot, validateCharacterEdgePose }
  from '../engine/character/shadow-edge-topology.mjs';

const MISSING = 0xffffffff;
const tetra = () => ({ positions: new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,0,1]),
  indices: new Uint32Array([0,2,1, 0,1,3, 1,2,3, 2,0,3]) });
function seams() {
  const base = tetra();
  const positions = new Float32Array(base.indices.length * 3);
  base.indices.forEach((v, i) => positions.set(base.positions.subarray(v * 3, v * 3 + 3), i * 3));
  return { positions, indices: Uint16Array.from(base.indices, (_, i) => i) };
}
function verifyAdjacency(s) {
  for (let e = 0; e < s.edges.length / 4; e++) {
    const [a, b, c, d] = s.edges.subarray(e * 4, e * 4 + 4);
    for (const [side, expected] of [[0, [a,b,c]], [1, [b,a,d]]]) {
      const face = s.adjacentFaces[e * 2 + side];
      if (face === MISSING) { assert.equal(expected[2], MISSING); continue; }
      const tri = Array.from(s.triangles.subarray(face * 3, face * 3 + 3));
      assert.ok([0,1,2].some(k => expected.every((v, j) => v === tri[(k + j) % 3])));
    }
    for (const v of [a,b,c,d]) if (v !== MISSING) assert.equal(s.representativeOf[v], v);
  }
}

test('closed oriented tetra has six directed edges and original face adjacency', () => {
  const { positions, indices } = tetra();
  const s = createCharacterEdgeTopology(positions, indices);
  assert.equal(s.usable, true);
  assert.equal(s.vertexCount, 4);
  assert.equal(s.triangleCount, 4);
  assert.equal(s.weldedVertexCount, 4);
  assert.equal(s.edges.length, 24);
  assert.deepEqual(s.counts, { boundary: 0, nonmanifold: 0, inconsistentOrientation: 0, degenerateFaces: 0 });
  assert.deepEqual(s.triangles, indices);
  verifyAdjacency(s);
  assert.equal(validateCharacterEdgePose(s, positions), true);
});

test('UV seams weld exactly to original indices, with canonical signed zero', () => {
  const { positions, indices } = seams();
  positions[9] = -0;
  const s = createCharacterEdgeTopology(positions, indices);
  assert.equal(s.usable, true);
  assert.equal(s.vertexCount, 12);
  assert.equal(s.weldedVertexCount, 4);
  assert.deepEqual(Array.from(new Set(s.representativeOf)), [0,1,2,5]);
  verifyAdjacency(s);
  assert.equal(validateCharacterEdgePose(s, positions), true);
  const posed = Float32Array.from(positions, v => v + 10);
  assert.equal(validateCharacterEdgePose(s, posed), true, 'pose is not assumed to be bind positions');
  posed[9] += 2 ** -20;
  assert.equal(validateCharacterEdgePose(s, posed), false);
});

test('no epsilon merging, including adjacent f32 and subnormal coordinates', () => {
  const positions = new Float32Array([1,0,0, 1 + 2 ** -23,0,0, 2 ** -149,0,0, 0,0,0]);
  const s = createCharacterEdgeTopology(positions, new Uint16Array([0,1,2]));
  assert.equal(s.weldedVertexCount, 4);
  assert.deepEqual(Array.from(s.representativeOf), [0,1,2,3]);
});

test('open and flipped faces fail closed without dropping triangles', () => {
  const { positions, indices } = tetra();
  const open = createCharacterEdgeTopology(positions, indices.subarray(0,9));
  assert.equal(open.counts.boundary, 3);
  assert.equal(open.triangleCount, 3);
  assert.equal(open.usable, false);
  assert.equal(validateCharacterEdgePose(open, positions), false);
  verifyAdjacency(open);
  [indices[0], indices[1]] = [indices[1], indices[0]];
  const flipped = createCharacterEdgeTopology(positions, indices);
  assert.equal(flipped.counts.inconsistentOrientation, 3);
  assert.equal(flipped.counts.boundary, 0);
  assert.equal(flipped.usable, false);
  assert.equal(flipped.triangles.length, 12);
});

test('nonmanifold edges retain first two incidences and count all faces', () => {
  const p = new Float32Array([0,0,0, 1,0,0, 0,1,0, 0,-1,0, 0,0,1]);
  const s = createCharacterEdgeTopology(p, new Uint32Array([0,1,2, 1,0,3, 0,1,4]));
  assert.equal(s.counts.nonmanifold, 1);
  assert.equal(s.counts.boundary, 6);
  assert.equal(s.usable, false);
  assert.deepEqual(Array.from(s.edges.subarray(0,4)), [0,1,2,3]);
  assert.deepEqual(Array.from(s.adjacentFaces.subarray(0,2)), [0,1]);
  assert.equal(s.triangles.length, 9);
});

test('repeated, welded and collinear degenerate faces are retained', () => {
  for (const positions of [new Float32Array([0,0,0, 1,0,0, 0,0,0]),
    new Float32Array([0,0,0, 1,0,0, 2,0,0])]) {
    const s = createCharacterEdgeTopology(positions, new Uint16Array([0,1,2, 0,0,1]));
    assert.equal(s.counts.degenerateFaces, 2);
    assert.equal(s.triangleCount, 2);
    assert.equal(s.triangles.length, 6);
    assert.equal(s.usable, false);
  }
  assert.equal(createCharacterEdgeTopology(new Float32Array(), new Uint32Array()).usable, false);
});

test('input mutation and corrupt public views never change owned topology', () => {
  const { positions, indices } = seams();
  const pose = positions.slice();
  const s = createCharacterEdgeTopology(positions, indices);
  const expected = getCharacterEdgeTopologySnapshot(s);
  positions.fill(123); indices.fill(0);
  s.edges.fill(0); s.triangles.fill(0); s.adjacentFaces.fill(0); s.representativeOf.fill(0);
  s.counts.boundary = 99; s.usable = false; s.vertexCount = 1;
  assert.deepEqual(getCharacterEdgeTopologySnapshot(s), expected);
  assert.equal(validateCharacterEdgePose(s, pose), true);
  const copy = getCharacterEdgeTopologySnapshot(s);
  copy.edges.fill(9); copy.triangles.fill(9); copy.adjacentFaces.fill(9); copy.representativeOf.fill(9);
  copy.counts.degenerateFaces = 99;
  assert.deepEqual(getCharacterEdgeTopologySnapshot(s), expected);
  pose[9] = 0.25;
  assert.equal(validateCharacterEdgePose(s, pose), false);
  for (const fake of [{ ...expected }, null, undefined, 3]) {
    assert.equal(validateCharacterEdgePose(fake, pose), false);
    assert.throws(() => getCharacterEdgeTopologySnapshot(fake), TypeError);
  }
});

test('pose rejects wrong shape/type, nonfinite values and every divergent axis', () => {
  const { positions, indices } = seams();
  const s = createCharacterEdgeTopology(positions, indices);
  for (const bad of [[], new Float64Array(positions), positions.subarray(3), null]) {
    assert.equal(validateCharacterEdgePose(s, bad), false);
  }
  for (let i = 0; i < positions.length; i++) {
    const p = positions.slice(); p[i] += 0.125;
    assert.equal(validateCharacterEdgePose(s, p), false, `divergence at ${i}`);
    for (const value of [NaN, Infinity, -Infinity]) {
      p[i] = value;
      assert.equal(validateCharacterEdgePose(s, p), false);
    }
  }
});

test('structural errors and limits reject, shared buffers never enter trusted checks', () => {
  const { positions, indices } = tetra();
  for (const [p, t] of [[[], indices], [new Float64Array(positions), indices], [positions, new Int32Array(indices)]]) {
    assert.throws(() => createCharacterEdgeTopology(p, t), TypeError);
  }
  for (const [p, t] of [[positions.subarray(1), indices], [positions, indices.subarray(1)],
    [positions, new Uint16Array([0,1,4])], [new Float32Array([NaN,0,0]), new Uint16Array()],
    [new Float32Array(262145 * 3), new Uint32Array()], [positions, new Uint32Array(131073 * 3)]]) {
    assert.throws(() => createCharacterEdgeTopology(p, t), RangeError);
  }
  const sharedPose = new Float32Array(new SharedArrayBuffer(positions.byteLength)); sharedPose.set(positions);
  const sharedIndices = new Uint32Array(new SharedArrayBuffer(indices.byteLength)); sharedIndices.set(indices);
  assert.throws(() => createCharacterEdgeTopology(sharedPose, indices), TypeError);
  assert.throws(() => createCharacterEdgeTopology(positions, sharedIndices), TypeError);
  assert.equal(validateCharacterEdgePose(createCharacterEdgeTopology(positions, indices), sharedPose), false);
});

test('typed subviews exclude unrelated backing data and detached poses fail closed', () => {
  const { positions, indices } = tetra();
  const p = new Float32Array(positions.length + 6); p.fill(NaN); p.set(positions, 3);
  const t = new Uint32Array(indices.length + 6); t.fill(MISSING); t.set(indices, 3);
  const s = createCharacterEdgeTopology(p.subarray(3, -3), t.subarray(3, -3));
  assert.equal(s.usable, true);
  structuredClone(positions.buffer, { transfer: [positions.buffer] });
  assert.equal(validateCharacterEdgePose(s, positions), false);
});

test('nonisolated browser without SharedArrayBuffer global remains supported', () => {
  const saved = globalThis.SharedArrayBuffer;
  try {
    globalThis.SharedArrayBuffer = undefined;
    const { positions, indices } = tetra();
    const s = createCharacterEdgeTopology(positions, indices);
    assert.equal(validateCharacterEdgePose(s, positions), true);
    assert.equal(getCharacterEdgeTopologySnapshot(s).usable, true);
  } finally {
    globalThis.SharedArrayBuffer = saved;
  }
});

const root = new URL('../assets/character/baked-v5/', import.meta.url);
const available = ['position.bin', 'indices.bin'].every(file => existsSync(new URL(file, root)));
test('optional cooked bind asset preserves every original triangle and exact weld', { skip: !available }, t => {
  const load = (file, Type) => {
    const bytes = readFileSync(new URL(file, root));
    return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  const positions = load('position.bin', Float32Array), indices = load('indices.bin', Uint32Array);
  const s = createCharacterEdgeTopology(positions, indices);
  assert.equal(s.vertexCount, positions.length / 3);
  assert.equal(s.triangleCount, indices.length / 3);
  assert.equal(s.triangles.length, indices.length);
  indices.forEach((v, i) => assert.equal(s.triangles[i], s.representativeOf[v]));
  s.representativeOf.forEach((rep, i) => {
    for (let axis = 0; axis < 3; axis++) assert.ok(positions[i * 3 + axis] === positions[rep * 3 + axis]);
  });
  assert.equal(validateCharacterEdgePose(s, positions), s.usable, 'bind input is not an animated-pose witness');
  t.diagnostic(JSON.stringify({ vertexCount: s.vertexCount, triangleCount: s.triangleCount,
    weldedVertexCount: s.weldedVertexCount, edgeCount: s.edges.length / 4, counts: s.counts, usable: s.usable }));
});
