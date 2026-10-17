import {readFileSync} from 'node:fs';
import {createCharacterShadowBvh} from '../engine/character/shadow-bvh.mjs';
import {createCharacterShadowRefitCache} from '../engine/character/shadow-refit-cache.mjs';

const root = new URL('../assets/character/baked-v5/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
const load = (file, Type) => {
  const b = readFileSync(new URL(file, root));
  return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const p = load(manifest.mesh.attributes.position.file, Float32Array);
const uv = load(manifest.mesh.attributes.uv.file, Float32Array);
const indices = load(manifest.mesh.indices.file, Uint32Array);
const model = new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const packet = createCharacterShadowBvh(p, indices);
const cachedPacket = createCharacterShadowBvh(p, indices);
const cached = createCharacterShadowRefitCache(cachedPacket);
const iterations = 120;
const measure = (update, moving) => {
  const samples = [];
  for (let i = 0; i < iterations + 10; i++) {
    model[12] = moving ? (i % 2) * 0.125 : 0;
    const t = performance.now();
    update(p, uv, model);
    if (i >= 10) samples.push(performance.now() - t);
  }
  samples.sort((a,b) => a-b);
  return {n: samples.length, medianMs: samples[59] * 0.5 + samples[60] * 0.5,
    p95Ms: samples[Math.ceil(samples.length * 0.95) - 1]};
};
// ABBA order per case reduces simple JIT/order bias; not a whole-frame benchmark.
const refit = (...args) => packet.refit(...args);
const results = [];
for (const moving of [false, true]) {
  results.push({moving, baselineA: measure(refit, moving), cachedA: measure(cached, moving),
    cachedB: measure(cached, moving), baselineB: measure(refit, moving)});
}
console.log(JSON.stringify({scope: 'Node CPU refit microbenchmark only; no GPU, browser FPS or native parity',
  triangles: indices.length / 3, packetBytes: packet.data.byteLength,
  cacheSnapshotBytes: model.byteLength + p.byteLength + uv.byteLength, iterations, results},null,2));
