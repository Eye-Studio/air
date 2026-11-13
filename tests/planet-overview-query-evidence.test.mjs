import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { createStaticMeshQueryPacket } from '../engine/render/static-mesh-query-packet.mjs';

test('far planet GPU capture authenticates scaled units and complete prepared geometry', () => {
  const zip = readFileSync(new URL('../docs/evidence/planet-overview-query-20261113/gpu.zip', import.meta.url));
  const sha = b => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zip), '2724e90ac9e01690df47fcea0cad81fce108a315675e4fce7eb968f12dcdc09f');
  const files = unzipSync(zip), bytes = name => { assert.ok(files[name], name); return Buffer.from(files[name]); };
  const json = name => JSON.parse(bytes(name));
  for (const [name, pin] of Object.entries(json('index.json').pins)) {
    assert.equal(bytes(name).length, pin.bytes); assert.equal(sha(bytes(name)), pin.sha256);
  }
  const array = (name, Type = Float32Array) => { const b = bytes(name); return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
  const packet = createStaticMeshQueryPacket([{ positions: array('overview-prepared-positions.bin'), normals: array('overview-prepared-normals.bin'),
    uvs: array('overview-prepared-uvs.bin'), indices: array('overview-prepared-indices.bin', Uint32Array), materialIndex: 0 }]);
  assert.deepEqual(Buffer.from(packet.data.buffer), bytes('overview-geometry.bin'));
  const metadata = json('overview-metadata.json');
  assert.equal(metadata.farOnly, true); assert.equal(metadata.queryMetersPerUnit, 1000); assert.equal(metadata.queryMinDistanceMeters, 1);
  assert.equal(metadata.triangleCount, 16128); assert.equal(metadata.vertexCount, 8385);
  const references = json('overview-fixture.json').reference, report = json('report.json');
  assert.equal(report.performanceAccepted, false); assert.deepEqual(json('errors.json'), []);
  for (const mode of ['nearest', 'any', 'budget']) {
    const raw = bytes(`overview-${mode}.bin`); assert.equal(raw.length, 70 * 64);
    for (let i = 0; i < 67; i++) {
      assert.equal(raw.readFloatLE(i * 64 + 44), i < 64 ? mode === 'budget' ? 3 : 1 : i === 66 ? 2 : 0);
      assert.equal(raw.readUInt32LE(i * 64 + 60), 1);
      if (mode === 'nearest' && i < 64)
        assert.ok(Math.abs(raw.readFloatLE(i * 64) - references[i].t) * metadata.queryMetersPerUnit < 1, 'Metres conversion, not millimetres');
    }
    for (let p = 67 * 64; p < raw.length; p += 4) assert.equal(raw.readUInt32LE(p), 0xdeadbeef);
  }
});
