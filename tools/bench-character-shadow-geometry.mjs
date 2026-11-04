import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createCharacterShadowBvh } from './fixtures/character-shadow-bvh-eade65b7.mjs';
import { createCharacterShadowGeometryBvh } from './candidates/character-shadow-geometry-api-rejected.mjs';
import { createCharacterShadowGeometryBvh as createStaticGeometryBvh } from '../engine/character/shadow-geometry.generated.mjs';
import { makeAuthoredRefitFixture } from './character-refit-fixture.mjs';
import {
  REFERENCE_SHA256, geometryOnlyShadowSource, compareShadowGeometry,
} from './candidates/character-shadow-geometry.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const bytes = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const source = readFileSync(new URL('./fixtures/character-shadow-bvh-eade65b7.mjs', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
assert.equal(hash(source), REFERENCE_SHA256);
const transformed = geometryOnlyShadowSource(source);
const { createCharacterShadowBvh: createCandidate } = await import(
  `data:text/javascript;base64,${Buffer.from(transformed).toString('base64')}`
);
const apiMode = process.argv.includes('--api');
const staticMode = process.argv.includes('--static-api');
if (process.argv.slice(2).length > 1 || process.argv.slice(2).some(arg => !['--api', '--static-api'].includes(arg))) {
  throw Error('Only one optional --api or --static-api mode is supported');
}
const explicitApi = apiMode || staticMode;
const apiSource = readFileSync(new URL(staticMode ? '../engine/character/shadow-geometry.generated.mjs'
  : './candidates/character-shadow-geometry-api-rejected.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

function restore(values, negativeZeros = []) {
  const result = Float32Array.from(values);
  for (const index of negativeZeros) result[index] = -0;
  return result;
}

function unusedZero(packet) {
  const words = new Uint32Array(packet.data.buffer, packet.data.byteOffset, packet.data.length);
  let checked = 0;
  for (let base = packet.triangleOffset; base < words.length; base += 16) {
    for (let slot = 9; slot < 16; slot++) {
      if (words[base + slot] !== 0) throw Error(`Candidate unused word ${base + slot}`);
      checked++;
    }
  }
  return checked;
}

function stats(raw) {
  const sorted = raw.slice().sort((a, b) => a - b);
  const quantile = p => {
    const index = (sorted.length - 1) * p;
    const lower = Math.floor(index);
    return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
  };
  return { medianMs: quantile(0.5), p95Ms: quantile(0.95), rawMs: raw };
}

const fixture = await makeAuthoredRefitFixture();
assert.equal(fixture.cases.length, 5);
assert.equal(fixture.vertexCount, 65691);
assert.equal(fixture.triangleCount, 94800);
const indexBytes = readFileSync(new URL('../assets/character/baked-v5/indices.bin', import.meta.url));
assert.equal(indexBytes.byteLength, fixture.triangleCount * 3 * 4);
const indices = new Uint32Array(indexBytes.buffer.slice(
  indexBytes.byteOffset, indexBytes.byteOffset + indexBytes.byteLength,
));
for (const index of indices) assert.ok(index < fixture.vertexCount);
const frames = fixture.cases.map(c => {
  assert.equal(c.expectStatus, 0);
  assert.equal(c.pose.length, fixture.vertexCount * 5);
  assert.equal(c.model.length, 16);
  const pose = restore(c.pose, c.negativeZeroPose);
  return {
    name: c.name, pose, positions: pose.subarray(0, fixture.vertexCount * 3),
    uvs: pose.subarray(fixture.vertexCount * 3), model: restore(c.model),
    expected: restore(c.expected, c.negativeZeroExpected),
  };
});
const reference = createCharacterShadowBvh(frames[0].positions, indices);
const candidate = (staticMode ? createStaticGeometryBvh : apiMode ? createCharacterShadowGeometryBvh : createCandidate)(frames[0].positions, indices);
const refitCandidate = frame => explicitApi
  ? candidate.refitPositions(frame.positions, frame.model)
  : candidate.refit(frame.positions, undefined, frame.model);
assert.equal(reference.nodeCount, fixture.nodeCount);
const wordsPerComparison = reference.nodeCount * 8 + reference.triCount * 9;
let expectedCheckedWords = 0;
let preflightCheckedWords = 0;
let measuredCheckedWords = 0;
let unusedCheckedWords = 0;
for (const frame of frames) {
  reference.refit(frame.positions, frame.uvs, frame.model);
  refitCandidate(frame);
  assert.equal(frame.expected.length, reference.data.length);
  expectedCheckedWords += compareShadowGeometry(reference, { ...reference, data: frame.expected });
  preflightCheckedWords += compareShadowGeometry(reference, candidate);
  unusedCheckedWords += unusedZero(candidate);
}

const timings = { reference: [], candidate: [] };
const packets = { reference, candidate };
const warmupPairs = 60;
const measuredPairs = 240;
const caseCounts = Object.fromEntries(frames.map(frame => [frame.name, 0]));
for (let pair = 0; pair < warmupPairs + measuredPairs; pair++) {
  const frame = frames[pair % frames.length];
  const measured = pair >= warmupPairs;
  const order = pair % 2 === 0 ? ['reference', 'candidate'] : ['candidate', 'reference'];
  for (const name of order) {
    const packet = packets[name];
    const uvs = name === 'reference' ? frame.uvs : undefined;
    const start = performance.now();
    if (name === 'candidate' && explicitApi) refitCandidate(frame);
    else packet.refit(frame.positions, uvs, frame.model);
    const elapsed = performance.now() - start;
    if (measured) timings[name].push(elapsed);
  }
  // Validation intentionally stays outside both timed refit calls.
  if (measured) {
    measuredCheckedWords += compareShadowGeometry(reference, candidate);
    unusedCheckedWords += unusedZero(candidate);
    caseCounts[frame.name]++;
  }
}
assert.equal(measuredCheckedWords, wordsPerComparison * measuredPairs);
assert.equal(timings.reference.length, 240);
assert.equal(timings.candidate.length, 240);
const baseline = stats(timings.reference);
const optimized = stats(timings.candidate);
const medianReductionPercent = (1 - optimized.medianMs / baseline.medianMs) * 100;
console.log(JSON.stringify({
  scope: 'CPU refit calls only; no skinning/upload/GPU/browser/native/FPS claim',
  reference: 'Frozen pre-API canonical eade65b7 factory; not historical d4 fixture',
  candidateMethod: staticMode ? 'static build-time specialized explicit geometry-only API (no runtime source evaluation)'
    : apiMode ? 'rejected geometry-only API (closure-constant mode; never production-enabled)' : 'isolated stripped-source candidate',
  hashes: {
    referenceSourceNormalizedLF: hash(source), candidateSourceNormalizedLF: hash(explicitApi ? apiSource : transformed),
    candidateTransform: hash(readFileSync(new URL('./candidates/character-shadow-geometry.mjs', import.meta.url))),
    indices: hash(bytes(indices)),
    cases: frames.map(frame => ({ name: frame.name, pose: hash(bytes(frame.pose)),
      model: hash(bytes(frame.model)), expectedPacket: hash(bytes(frame.expected)) })),
  },
  vertices: fixture.vertexCount, triangles: reference.triCount, nodes: reference.nodeCount,
  triangleStrideFloats: 16, packetBytes: reference.data.byteLength,
  warmupPairs, measuredPairs, order: 'alternating AB/BA', caseCounts,
  quantiles: 'Hyndman-Fan type 7: h=(n-1)*p, linear interpolation',
  exactGeometry: { wordsPerComparison, expectedCheckedWords, preflightCheckedWords,
    measuredCheckedWords, totalCheckedWords: expectedCheckedWords + preflightCheckedWords + measuredCheckedWords },
  unusedUVZero: { passed: true, slots: '9..14 UV plus padding15', checkedWords: unusedCheckedWords },
  canonical: baseline, geometryCandidate: optimized, medianReductionPercent,
  gate: { minimumMedianReductionPercent: 5, p95NoWorse: optimized.p95Ms <= baseline.p95Ms,
    passed: medianReductionPercent >= 5 && optimized.p95Ms <= baseline.p95Ms },
}, null, 2));
