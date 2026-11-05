import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeCharacterRasterPairFixture as encode, decodeCharacterRasterPairFixture as decode } from '../tools/character-raster-pair-codec.mjs';

function fixture(count = 600) {
  const floats = n => Array.from({ length: n }, (_, i) => Math.fround((i % 17 - 8) / 7));
  const matrix = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, Math.PI, 1 + Number.EPSILON, -4, 1];
  const cases = Array.from({ length: 4 }, (_, i) => ({ name: `pose-${i}`, positions: floats(count * 3).map(n => Math.fround(n + i)),
    normals: floats(count * 3), pose: { boneMatrices: matrix(), bindMatrixInverse: matrix(), matrixWorld: matrix() },
    modelMatrix: matrix().map((n, j) => j === 12 ? n + i : n) }));
  for (const [i, entry] of cases.entries()) {
    const previous = cases[Math.max(0, i - 1)];
    entry.previousPositions = previous.positions.slice();
    entry.previousModelMatrix = previous.modelMatrix.slice();
  }
  const uvs = floats(count * 2);
  return { source: { boneCount: 1, uvs, skinData: { vertexCount: count, bindPositions: floats(count * 3),
    bindNormals: floats(count * 3), skinIndices: Array(count * 4).fill(0), skinWeights: floats(count * 4) } },
    mesh: { vertexCount: count, indexCount: count * 3, indices: Array.from({ length: count * 3 }, (_, i) => i % count),
      uvs: uvs.slice(), staticUvs: true }, cases,
    textures: { color: 'color.png', normal: 'normal.png', metallic: 'metal.png', roughness: 'rough.png', flipY: true } };
}

test('large streams use explicit little-endian f32/u32 base64; matrices retain doubles', () => {
  const original = fixture();
  const packed = encode(original);
  assert.equal(packed.mesh.indices.type, 'u32');
  assert.equal(packed.source.skinData.skinIndices.type, 'u32');
  assert.equal(packed.cases[0].positions.type, 'f32');
  assert.equal(packed.cases[0].positions.endian, 'little');
  const view = new DataView(Uint8Array.from(atob(packed.mesh.indices.base64), c => c.charCodeAt(0)).buffer);
  assert.equal(view.getUint32(4, true), 1);
  const decoded = decode(JSON.parse(JSON.stringify(packed)));
  assert.ok(decoded.mesh.indices instanceof Uint32Array);
  assert.ok(decoded.cases[0].positions instanceof Float32Array);
  assert.deepEqual(Array.from(decoded.mesh.indices), original.mesh.indices);
  for (const [i, entry] of decoded.cases.entries()) {
    assert.deepEqual(Array.from(entry.positions), original.cases[i].positions);
    assert.deepEqual(Array.from(entry.normals), original.cases[i].normals);
    assert.deepEqual(entry.pose, original.cases[i].pose);
    assert.deepEqual(entry.modelMatrix, original.cases[i].modelMatrix);
  }
  assert.deepEqual(encode(decoded), packed);
});

test('previous streams/models are references and source identity is stable', () => {
  const packed = encode(fixture());
  for (const [i, entry] of packed.cases.entries()) {
    assert.equal(entry.previousCase, Math.max(0, i - 1));
    assert.equal('previousPositions' in entry, false);
    assert.equal('previousModelMatrix' in entry, false);
  }
  const decoded = decode(packed), source = decoded.source;
  for (const [i, entry] of decoded.cases.entries()) {
    assert.equal(entry.previousPositions, decoded.cases[Math.max(0, i - 1)].positions);
    assert.equal(entry.previousModelMatrix, decoded.cases[Math.max(0, i - 1)].modelMatrix);
    assert.equal(decoded.source, source);
  }
});

test('small arrays remain JSON arrays on wire but decode to typed streams', () => {
  const original = fixture(3), packed = encode(original);
  assert.ok(Array.isArray(packed.mesh.indices));
  const decoded = decode(packed);
  assert.deepEqual(Array.from(decoded.source.skinData.skinWeights), original.source.skinData.skinWeights);
  assert.ok(decoded.source.skinData.skinIndices instanceof Uint32Array);
});

test('malformed base64, metadata, nonfinite streams and references reject', () => {
  const packed = encode(fixture());
  const bad = mutate => { const copy = structuredClone(packed); mutate(copy); assert.throws(() => decode(copy), /Invalid character raster codec/); };
  bad(p => { p.format = 'other'; });
  bad(p => { p.cases[0].positions.base64 = '!'.repeat(p.cases[0].positions.base64.length); });
  bad(p => { p.cases[0].positions.base64 = p.cases[0].positions.base64.slice(4); });
  bad(p => { p.cases[0].positions.length++; });
  bad(p => { p.cases[0].positions.endian = 'big'; });
  bad(p => { p.cases[0].positions.type = 'u32'; });
  bad(p => { p.cases[0].pose.matrixWorld[0] = Infinity; });
  bad(p => { p.cases[2].previousCase = 2; });
  bad(p => { p.cases[0].previousCase = -1; });
  bad(p => { p.cases[1].previousPositions = []; });
  bad(p => { p.mesh.indexCount = 2 ** 32; });
  bad(p => { p.source.skinData.vertexCount = 2 ** 32; });
  bad(p => {
    p.source.skinData.vertexCount = p.mesh.vertexCount = 1024 * 1024;
    p.cases = Array(64).fill(p.cases[0]);
  });
  const padded = encode(fixture(601));
  const encoded = padded.source.skinData.skinIndices.base64;
  assert.ok(encoded.endsWith('=='));
  padded.source.skinData.skinIndices.base64 = `${encoded.slice(0, -3)}B==`;
  assert.throws(() => decode(padded), /base64 padding bits/);
  bad(p => {
    const bytes = Uint8Array.from(atob(p.cases[0].positions.base64), c => c.charCodeAt(0));
    new DataView(bytes.buffer).setFloat32(0, NaN, true);
    p.cases[0].positions.base64 = btoa(String.fromCharCode(...bytes));
  });
  bad(p => {
    const bytes = Uint8Array.from(atob(p.mesh.indices.base64), c => c.charCodeAt(0));
    new DataView(bytes.buffer).setUint32(0, 0xffffffff, true);
    p.mesh.indices.base64 = btoa(String.fromCharCode(...bytes));
  });
});

test('encoding rejects silent f32 loss, invalid integers and mismatched history', () => {
  for (const mutate of [f => { f.cases[0].positions[0] = Math.PI; },
    f => { f.mesh.indices[0] = .5; }, f => { f.source.skinData.skinIndices[0] = 1; },
    f => { f.cases[1].previousPositions[0] = 0; }]) {
    const input = fixture(3); mutate(input);
    assert.throws(() => encode(input), /Invalid character raster codec/);
  }
});
