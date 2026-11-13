import test from 'node:test';
import assert from 'node:assert/strict';
import { createRebasedStaticMeshQuery as build } from '../engine/render/rebased-static-mesh-query.mjs';
import { createStaticMeshQueryPacket, validateStaticMeshQueryPacket } from '../engine/render/static-mesh-query-packet.mjs';

const identity = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const mesh = () => ({ positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]),
  uvs: new Float32Array([.1, .2, .3, .4, .5, .6]), indices: new Uint16Array([0, 1, 2]), materialIndex: 42 });
const args = () => ({ meshes: [mesh()], anchor: [0, 0, 0], axes: identity(), queryOrigin: [0, 0, 0] });
const triangle = packet => Array.from(packet.data.subarray(packet.triangleOffset, packet.triangleOffset + 9));

test('prepared render meshes reproduce query geometry and own every input array', () => {
  const input=args(),result=build(input),prepared=result.meshes[0];
  assert.ok(Object.isFrozen(result.meshes)&&Object.isFrozen(prepared));
  assert.ok(prepared.positions instanceof Float32Array);
  const rebuilt=createStaticMeshQueryPacket(result.meshes);
  assert.deepEqual(rebuilt.data,result.packet.data);assert.deepEqual(rebuilt.normals,result.packet.normals);
  const before=structuredClone(prepared);
  for(const key of ['positions','normals','uvs','indices'])input.meshes[0][key].fill(0);
  assert.deepEqual(prepared,before);
  const packetBefore=result.packet.data.slice();prepared.positions.fill(100);
  assert.deepEqual(result.packet.data,packetBefore,'Editing caller-owned render arrays does not silently refit the query packet');
});

test('F64 rebasing before addition preserves centimetre local detail at 1e12', () => {
  const a = args(); a.anchor = [1e12, -1e12, 1e12]; a.queryOrigin = [1e12 + .25, -1e12 - .125, 1e12 + .5];
  a.meshes[0].positions = new Float64Array([.01, .02, .03, .02, .02, .03, .01, .03, .03]);
  const r = build(a); validateStaticMeshQueryPacket(r.packet);
  const delta = [-.25, .125, -.5], expected = Array.from(a.meshes[0].positions, (v, i) => Math.fround(v + delta[i % 3]));
  assert.deepEqual(triangle(r.packet), expected);
  assert.ok(r.maxObservedComponentRoundingMeters < 3e-8);
  assert.ok(Math.abs(((1e12 + .01) - (1e12 + .25)) - (-.24)) > 1e-6);
});

test('basis columns rotate positions and normals while retaining UV/index/material mapping', () => {
  const a = args(); a.anchor = [100, 200, 300]; a.queryOrigin = [99, 198, 297];
  a.axes = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
  a.meshes.push({ ...mesh(), indices: new Uint32Array([2, 1, 0]), materialIndex: 65535 });
  const r = build(a), p = r.packet; validateStaticMeshQueryPacket(p);
  assert.deepEqual(triangle(p), [1, 2, 3, 1, 3, 3, 0, 2, 3]);
  assert.deepEqual(Array.from(p.normals.subarray(0, 9)), [0, 1, 0, 0, 1, 0, 0, 1, 0]);
  assert.deepEqual(Array.from(p.data.subarray(p.triangleOffset + 9, p.triangleOffset + 15)), Array.from(a.meshes[0].uvs));
  assert.equal(p.data[p.triangleOffset + 15], 42); assert.equal(p.data[p.triangleOffset + 31], 65535);
});

test('frame snapshot and packet have no input aliases or mutation leaks', () => {
  const a = args(), before = structuredClone(a), r = build(a), packet = structuredClone(r.packet);
  assert.deepEqual(a, before);
  a.anchor.fill(99); a.queryOrigin.fill(99); a.axes[0].fill(99);
  a.meshes[0].positions.fill(99); a.meshes[0].normals.fill(0); a.meshes[0].uvs.fill(99); a.meshes[0].indices.fill(2);
  assert.deepEqual(r.packet, packet); assert.deepEqual(r.frame.anchor, [0, 0, 0]);
  assert.ok(Object.isFrozen(r.frame) && Object.isFrozen(r.frame.axes) && r.frame.axes.every(Object.isFrozen));
  assert.throws(() => { r.frame.queryOrigin[0] = 1; }, TypeError);
  assert.throws(() => { r.frame.axes[0][0] = 1; }, TypeError);
  const other = build(args()); r.packet.data.fill(0); assert.deepEqual(other.packet, packet);
});

test('basis, range, shape, F64 requirement, index, material and UV failures reject', () => {
  const mutations = [
    a => { a.axes[2][2] = -1; }, a => { a.axes[0][1] = .1; }, a => { a.axes[0][0] = 2; },
    a => { a.axes[0][0] = NaN; }, a => { a.anchor[0] = Infinity; }, a => { a.queryOrigin = [0, 0]; },
    a => { delete a.anchor[0]; }, a => { delete a.queryOrigin[1]; },
    a => { delete a.axes[0][1]; }, a => { delete a.axes[1]; },
    a => { a.maxLocalMeters = 65537; }, a => { a.maxLocalMeters = 0; },
    a => { a.meshes[0].positions[0] = 65537; }, a => { a.anchor[0] = 65537; },
    a => { a.meshes[0].positions = new Float32Array(9); }, a => { a.meshes[0].positions[0] = NaN; },
    a => { delete a.meshes[0].uvs; }, a => { a.meshes[0].uvs = new Float64Array(6); },
    a => { a.meshes[0].uvs[0] = NaN; }, a => { a.meshes[0].normals.fill(0); },
    a => { a.meshes[0].normals[0] = Infinity; }, a => { a.meshes[0].indices[2] = 3; },
    a => { a.meshes[0].indices = new Uint32Array(2); }, a => { a.meshes[0].materialIndex = 65536; },
    a => { a.meshes = []; }, a => { a.meshes = Array.from({ length: 65 }, mesh); },
  ];
  for (const mutate of mutations) { const a = args(); mutate(a); assert.throws(() => build(a)); }
  const a = args(); a.maxLocalMeters = .1; a.meshes[0].positions.fill(0); a.meshes[0].positions[0] = .1;
  assert.throws(() => build(a), /local query domain/); // F32 cast crosses the caller's exact limit.
});

test('shared buffers and combined budget reject before output conversion/value scan', () => {
  for (const [key, Type] of [['positions', Float64Array], ['normals', Float32Array], ['uvs', Float32Array], ['indices', Uint16Array]]) {
    const a = args(), old = a.meshes[0][key];
    a.meshes[0][key] = new Type(new SharedArrayBuffer(old.byteLength));
    assert.throws(() => build(a), /Shared/);
  }
  const a = args(); a.meshes[0].positions[0] = NaN;
  a.meshes[0].indices = new Uint32Array((131072 + 1) * 3);
  assert.throws(() => build(a), /budget/);
  const b = args(), m = mesh(); m.indices = new Uint32Array(65537 * 3); b.meshes = [m, m];
  assert.throws(() => build(b), /budget/);
  assert.equal(build({ ...args(), meshes: Array.from({ length: 64 }, mesh) }).packet.triCount, 64);
});

test('large/subnormal normals rotate safely and local boundary positions are not clamped', () => {
  const a = args(); a.meshes[0].normals.set([3e38, 3e38, 0, 1e-45, 0, 0, 0, 0, -1e-45]);
  a.meshes[0].positions[0] = 65536;
  const r = build(a); validateStaticMeshQueryPacket(r.packet);
  assert.equal(triangle(r.packet)[0], 65536);
  assert.ok(r.maxObservedComponentRoundingMeters >= 0);
});
