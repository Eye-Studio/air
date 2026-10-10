import { createCharacterShadowBvh as candidate } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowBvh as original } from './fixtures/character-shadow-bvh-d4c8d8a.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function samePacket(a, b) {
  const left = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const right = new Uint32Array(b.buffer, b.byteOffset, b.length);
  if (left.length !== right.length) throw new Error('Packet length mismatch');
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) throw new Error(`Packet word ${i} differs: ${left[i]} / ${right[i]}`);
  }
}
function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return { medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: sorted[Math.floor(sorted.length * 0.95)] };
}

export function benchmarkCharacterCpuRefit(positions, indices, uvs, samples = null, iterations = 240) {
  if (!Number.isInteger(iterations) || iterations < 20) throw new RangeError('iterations must be >=20');
  const frames = samples ?? [{ name: 'authored-bind', positions, uvs, model: identity() }];
  if (!frames.length) throw new Error('No poses');
  const reference = original(frames[0].positions, indices);
  const actual = candidate(frames[0].positions, indices);
  let checkedWords = 0;
  for (const frame of frames) {
    const args = [frame.positions, frame.uvs ?? uvs, frame.model ?? identity()];
    reference.refit(...args); actual.refit(...args);
    samePacket(reference.data, actual.data);
    if (frame.expected) samePacket(actual.data, frame.expected);
    checkedWords += actual.data.length;
  }
  // Alternating order avoids always warming the same implementation first.
  const timings = { original: [], candidate: [] };
  for (let i = -60; i < iterations; i++) {
    const frame = frames[(i + 60) % frames.length];
    const args = [frame.positions, frame.uvs ?? uvs, frame.model ?? identity()];
    const order = i % 2 ? [['candidate', actual], ['original', reference]] : [['original', reference], ['candidate', actual]];
    for (const [name, packet] of order) {
      const start = performance.now(); packet.refit(...args);
      if (i >= 0) timings[name].push(performance.now() - start);
    }
  }
  samePacket(reference.data, actual.data);
  const baseline = stats(timings.original), optimized = stats(timings.candidate);
  return { scope: 'CPU refit only; not skinning/upload/GPU/frame rate',
    triangles: actual.triCount, nodes: actual.nodeCount, packetBytes: actual.data.byteLength,
    samples: frames.map(frame => frame.name), checkedWords, iterations,
    removedLeafScratchBytes: actual.triCount * 24, original: baseline, candidate: optimized,
    medianReductionPercent: (1 - optimized.medianMs / baseline.medianMs) * 100 };
}

if (typeof process !== 'undefined' && process.argv[1] &&
    new URL(import.meta.url).pathname.endsWith('/' + process.argv[1].replaceAll('\\', '/').split('/').pop())) {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const root = resolve(process.argv[2] ?? 'assets/character/baked-v5');
  const array = (name, Type) => {
    const bytes = readFileSync(resolve(root, name));
    return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  const positions = array('position.bin', Float32Array), indices = array('indices.bin', Uint32Array);
  const uvs = array('uv.bin', Float32Array);
  let frames = null;
  if (process.argv[3]) {
    const fixture = JSON.parse(readFileSync(resolve(process.argv[3]), 'utf8'));
    if (fixture.vertexCount !== positions.length / 3 || fixture.triangleCount !== indices.length / 3) throw new Error('Authored fixture topology differs');
    frames = fixture.cases.filter(c => !c.expectStatus).map(c => {
      const pose = Float32Array.from(c.pose);
      for (const i of c.negativeZeroPose ?? []) pose[i] = -0;
      const expected = Float32Array.from(c.expected);
      for (const i of c.negativeZeroExpected ?? []) expected[i] = -0;
      return { name: c.name, positions: pose.slice(0, positions.length), uvs: pose.slice(positions.length),
        model: Float32Array.from(c.model), expected };
    });
  }
  console.log(JSON.stringify(benchmarkCharacterCpuRefit(positions, indices, uvs, frames), null, 2));
}
