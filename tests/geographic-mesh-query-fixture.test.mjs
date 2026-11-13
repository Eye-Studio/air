import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { validateStaticMeshQueryPacket } from '../engine/render/static-mesh-query-packet.mjs';
import { buildGeographicMeshQueryFixture as build } from '../tools/helpers/geographic-mesh-query-fixture.mjs';

const source = () => encodeGlobalRelief(16, 8, Float32Array.from({ length: 128 }, (_, i) => 300 + i));

test('actual geographic patch yields 64 authored hits, three misses and invalid last ray', async () => {
  const bytes = source(), original = Uint8Array.from(bytes), r = await build(bytes);
  validateStaticMeshQueryPacket(r.packet);
  assert.deepEqual(bytes, original);
  assert.equal(r.metadata.sourceSHA256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(r.metadata.sourceBytes, bytes.length);
  assert.deepEqual(r.metadata.grid, { cells: 16, count: 17, vertexCount: 289, triangleCount: 512 });
  assert.deepEqual(r.metadata.sourceGrid, { width: 16, height: 8 });
  assert.equal(r.packet.triCount, 512);
  assert.strictEqual(r.frame, r.metadata.frame);
  assert.equal(r.renderMeshes.length, 1);
  assert.ok(Object.isFrozen(r.renderMeshes) && Object.isFrozen(r.renderMeshes[0]));
  const mesh = r.renderMeshes[0];
  assert.ok(mesh.positions instanceof Float32Array && mesh.normals instanceof Float32Array);
  assert.ok(mesh.uvs instanceof Float32Array && mesh.indices instanceof Uint32Array);
  for (let t = 0; t < r.packet.triCount; t++) for (let v = 0; v < 3; v++) {
    const index = mesh.indices[t * 3 + v];
    for (let k = 0; k < 3; k++) assert.equal(
      r.packet.data[r.packet.triangleOffset + t * 16 + v * 3 + k], mesh.positions[index * 3 + k]);
  }
  assert.equal(r.rays.length, 68);
  assert.deepEqual(r.authoredDistances, [...Array(64).fill(20), -1, -1, -1, null]);
  for (const ray of r.rays) { assert.equal(ray.length, 8); assert.ok(ray.every(Number.isFinite)); }
  for (const ray of r.rays.slice(0, 67)) assert.ok(Math.abs(Math.hypot(...ray.slice(4, 7)) - 1) < 1e-7);
  assert.deepEqual(r.rays.at(-1).slice(4, 7), [0, 0, 0]);
  assert.equal(r.rays[66][7], 10);
  assert.ok(r.metadata.anchorHeight > 300);
  assert.equal(r.metadata.verticalDatum.input, 'egm2008-orthometric');
  assert.equal(r.metadata.maxSampledGridMeshHeightDifferenceMeters, 0);
  assert.ok(Number.isFinite(r.metadata.maxSampledBaseHeightResidualMeters));
  assert.ok(r.metadata.maxSampledBaseHeightResidualMeters > 0);
  assert.ok(r.metadata.maxSampledBaseHeightResidualMeters < .001);
  assert.equal('maxSampledHeightDifferenceMeters' in r.metadata, false);
  assert.ok(r.metadata.maxObservedComponentRoundingMeters < .0001);
  assert.match(r.metadata.scope, /not planet clear/);
  const packetBefore = r.packet.data.slice();
  mesh.positions.fill(0);
  assert.deepEqual(r.packet.data, packetBefore); // Caller-owned render data is not a live packet alias.
});

test('source snapshot survives caller mutation while awaiting VM source loads', async () => {
  const bytes = source(), expected = await build(bytes), pending = build(bytes);
  bytes.fill(0);
  const actual = await pending;
  assert.deepEqual(actual, expected);
  actual.packet.data.fill(0);
  assert.ok(expected.packet.data.some(v => v !== 0));
});

test('invalid/missing heights fail rather than inventing a zero-height plane', async () => {
  await assert.rejects(build(new Uint8Array(32)), /header/);
  const bytes = source(); new DataView(bytes.buffer, bytes.byteOffset).setFloat32(32, NaN, true);
  await assert.rejects(build(bytes), /elevation/);
  await assert.rejects(build(new Uint8Array(new SharedArrayBuffer(32))), /Unshared/);
});
