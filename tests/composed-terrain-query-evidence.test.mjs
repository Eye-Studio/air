import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { createStaticMeshQueryPacket } from '../engine/render/static-mesh-query-packet.mjs';

test('actual v4 CPU composition feeds the same prepared triangle query packet on GPU', () => {
  const zip = readFileSync(new URL('../docs/evidence/composed-terrain-query-20261113/gpu.zip', import.meta.url));
  const sha = b => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zip), 'b55ce24480871d172cb85fb45e936f710a3bbfa59322fbfae8b920b974312c5c');
  const files = unzipSync(zip), bytes = name => { assert.ok(files[name], name); return Buffer.from(files[name]); };
  const json = name => JSON.parse(bytes(name));
  for (const [name, pin] of Object.entries(json('index.json').pins)) {
    assert.equal(bytes(name).length, pin.bytes); assert.equal(sha(bytes(name)), pin.sha256);
  }
  const array = (name, Type = Float32Array) => { const b = bytes(name); return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
  const packet = createStaticMeshQueryPacket([{ positions: array('composed-prepared-positions.bin'), normals: array('composed-prepared-normals.bin'),
    uvs: array('composed-prepared-uvs.bin'), indices: array('composed-prepared-indices.bin', Uint32Array), materialIndex: 0 }]);
  assert.deepEqual(Buffer.from(packet.data.buffer), bytes('composed-geometry.bin'));
  assert.deepEqual(Buffer.from(packet.normals.buffer), bytes('composed-normals.bin'));
  const source = json('cpu-residual-report.json');
  assert.equal(source.sourceVersion, 4);
  assert.equal(source.sourceSHA256, '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945');
  assert.equal(source.vertices, 4225); assert.equal(source.triangles, 8192); assert.equal(source.residuals.length, 64);
  assert.equal(source.maxSampledAbsoluteResidual, Math.max(...source.residuals.map(r => Math.abs(r.residual))));
  assert.equal(source.maxSampledAbsoluteResidual, .005830004012693735);
  assert.equal(packet.triCount, 8192); assert.deepEqual(json('errors.json'), []);
  for (const mode of ['nearest', 'any', 'budget']) {
    const raw = bytes(`composed-${mode}.bin`); assert.equal(raw.length, 70 * 64);
    for (let i = 0; i < 67; i++) {
      const expected = i < 64 ? mode === 'budget' ? 3 : 1 : i === 66 ? 2 : 0;
      assert.equal(raw.readFloatLE(i * 64 + 44), expected); assert.equal(raw.readUInt32LE(i * 64 + 60), 1);
    }
    for (let p = 67 * 64; p < raw.length; p += 4) assert.equal(raw.readUInt32LE(p), 0xdeadbeef);
  }
});
