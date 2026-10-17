import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCharacterShadowBvh} from '../engine/character/shadow-bvh.mjs';
import {createCharacterShadowRefitCache} from '../engine/character/shadow-refit-cache.mjs';

const identity = () => new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const bytes = p => new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength);
function fixture() {
  const positions = new Float32Array([0,0,0,1,0,0,0,1,0,1,1,0]);
  const indices = new Uint32Array([0,1,2,1,3,2]);
  const uvs = new Float32Array([0,0,1,0,0,1,1,1]);
  const model = identity();
  const packet = createCharacterShadowBvh(positions, indices);
  const oracle = createCharacterShadowBvh(positions, indices);
  let calls = 0;
  const refit = packet.refit;
  packet.refit = (...args) => {calls++; return refit(...args);};
  return {positions, uvs, model, packet, oracle, cached: createCharacterShadowRefitCache(packet), calls: () => calls};
}

test('identical inputs reuse packet even in different buffers; first request always refits', () => {
  const f = fixture();
  for (let i = 0; i < 3; i++) {
    assert.equal(f.cached(new Float32Array(f.positions), new Float32Array(f.uvs), new Float32Array(f.model)), f.packet);
  }
  assert.equal(f.calls(), 1);
  f.oracle.refit(f.positions, f.uvs, f.model);
  assert.deepEqual(bytes(f.packet), bytes(f.oracle));
});

test('same-buffer vertex, UV, orientation and render-origin changes invalidate byte-exactly', () => {
  const f = fixture();
  const changes = [() => {}, () => {f.positions[1] = 0.25;}, () => {f.uvs[3] = 0.125;},
    () => {f.model[0] = -1;}, () => {f.model[12] = 1234.5;}, () => {f.model[13] = -0;}];
  for (let i = 0; i < changes.length; i++) {
    changes[i]();
    f.cached(f.positions, f.uvs, f.model);
    f.oracle.refit(f.positions, f.uvs, f.model);
    assert.deepEqual(bytes(f.packet), bytes(f.oracle));
    f.cached(f.positions, f.uvs, f.model);
    assert.equal(f.calls(), i + 1);
  }
  f.model[13] = 0;
  f.cached(f.positions, f.uvs, f.model);
  assert.equal(f.calls(), changes.length + 1, 'signed zero is not rounded into a cache hit');
});

test('failed refit invalidates cache; nonfinite and invalid shapes retain original errors', () => {
  const f = fixture();
  f.cached(f.positions, f.uvs, f.model);
  f.uvs[0] = NaN;
  assert.throws(() => f.cached(f.positions, f.uvs, f.model), /non-finite/);
  f.uvs[0] = 0;
  f.cached(f.positions, f.uvs, f.model);
  assert.equal(f.calls(), 3);
  for (const [p, uv, m] of [[f.positions.subarray(0,3), f.uvs, f.model],
    [f.positions, f.uvs, f.model.subarray(0,15)], [[], f.uvs, f.model]]) {
    assert.throws(() => f.cached(p, uv, m));
  }
});

test('generic matrices and output-aliased UVs always preserve uncached refit semantics', () => {
  const f = fixture();
  for (let i = 0; i < 2; i++) {
    f.cached(f.positions, f.uvs, Array.from(f.model));
    f.oracle.refit(f.positions, f.uvs, Array.from(f.model));
  }
  assert.equal(f.calls(), 2);
  for (let i = 0; i < 2; i++) {
    f.cached(f.positions, f.packet.data.subarray(0,8), f.model);
    f.oracle.refit(f.positions, f.oracle.data.subarray(0,8), f.model);
    assert.deepEqual(bytes(f.packet), bytes(f.oracle));
  }
  assert.equal(f.calls(), 4);
  const shared = new Float32Array(new SharedArrayBuffer(f.positions.byteLength));
  shared.set(f.positions);
  for (let i = 0; i < 2; i++) {
    f.cached(shared, f.uvs, f.model);
    f.oracle.refit(shared, f.uvs, f.model);
    assert.deepEqual(bytes(f.packet), bytes(f.oracle));
  }
  assert.equal(f.calls(), 6, 'shared inputs cannot be trusted between reads');
});

test('full authored character retains every triangle across cached and animated poses', () => {
  const root = new URL('../assets/character/baked-v5/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
  const load = (file, Type) => {
    const b = readFileSync(new URL(file, root));
    return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  const p = load(manifest.mesh.attributes.position.file, Float32Array);
  const uv = load(manifest.mesh.attributes.uv.file, Float32Array);
  const indices = load(manifest.mesh.indices.file, Uint32Array);
  const packet = createCharacterShadowBvh(p, indices), oracle = createCharacterShadowBvh(p, indices);
  const cached = createCharacterShadowRefitCache(packet), model = identity();
  assert.ok(packet.triCount > 65536);
  for (let i = 0; i < 3; i++) {
    if (i) {p[i * 3] += 0.01; model[12] += 1;}
    cached(p, uv, model);
    oracle.refit(p, uv, model);
    assert.deepEqual(bytes(packet), bytes(oracle));
    cached(p, uv, model);
    assert.deepEqual(bytes(packet), bytes(oracle));
  }
});

test('production character layer owns the cache without replacing the public BVH refit', () => {
  const source = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');
  assert.match(source, /shadowRefit \?\?= createCharacterShadowRefitCache\(shadowBvh\)/);
  assert.match(source, /return shadowRefit\(positions, uvs, modelMatrix\)/);
});
