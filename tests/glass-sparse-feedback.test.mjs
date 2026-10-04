import test from 'node:test';
import assert from 'node:assert/strict';
import { GLASS_FEEDBACK_BYTES, GLASS_FEEDBACK_OFFSETS, decodeGlassGpuFeedback,
  decodePublishedGlassPose } from '../engine/game/glass-gpu-feedback.mjs';
import { SPARSE_GLASS_FEEDBACK_BYTES, SPARSE_GLASS_FEEDBACK_OFFSETS,
  decodeSparseGlassGpuFeedback } from '../engine/game/glass-sparse-feedback.mjs';
import { decodeSparsePublication } from '../engine/water/sparse-publication.mjs';

const options = Object.freeze({ tileCapacity: 4, nodeCapacity: 108, referenceCapacity: 8,
  pitch: .013, tileCells: 2, geometry: Object.freeze({ influenceM: Math.fround(.1), radiusM: Math.fround(.04) }) });

function packet(empty = false) {
  const data = new ArrayBuffer(SPARSE_GLASS_FEEDBACK_BYTES);
  const words = new Uint32Array(data), floats = new Float32Array(data);
  words.set([3, empty ? 0 : 1, empty ? 0 : 27, empty ? 0 : 2]);
  floats.set([options.pitch, options.geometry.influenceM], 4);
  words.set([2, 108], 6);
  floats[8] = options.geometry.radiusM;
  words.set([4, 8, empty ? 0 : 54], 10);
  floats.set([.1, -.2, .3, 0, 0, 0, 0, 1, 2, -1e-7, 0, 0], 16);
  words.set([0, words[2], words[1], words[12]], 29);
  return { data, words, floats };
}

test('compact raw-u32 ABI decodes populated and empty success without mutation', () => {
  assert.equal(SPARSE_GLASS_FEEDBACK_BYTES, 132);
  assert.deepEqual(SPARSE_GLASS_FEEDBACK_OFFSETS, { header: 0, pose: 64, root: 112, surface: 116 });
  assert.ok(Object.isFrozen(SPARSE_GLASS_FEEDBACK_OFFSETS));
  for (const empty of [false, true]) {
    const p = packet(empty), before = p.data.slice(0);
    assert.deepEqual(decodeSparseGlassGpuFeedback(p.data, options), {
      position: { x: Math.fround(.1), y: Math.fround(-.2), z: Math.fround(.3) },
      orientation: { x: 0, y: 0, z: 0, w: 1 }, clock: 2 + Math.fround(-1e-7),
      nodeCount: empty ? 0 : 27, tileCount: empty ? 0 : 1,
    });
    assert.deepEqual(p.data, before);
    // An independent full-publication admission agrees on these valid fixtures.
    const full = new Uint32Array(32 + options.tileCapacity * 4 + options.nodeCapacity * 4);
    full.set(p.words.subarray(0, 28));
    const decoded = decodeSparsePublication(full, p.words.slice(29, 33), 0);
    assert.equal(decoded.nodeCount, p.words[2]);
    assert.equal(decoded.tileCount, p.words[1]);
  }
});

test('integer header fields reject float-model headers, malformed capacities and reserved bits', () => {
  for (const [index, value] of [[0, 0], [0, 1], [0, 2], [0, 4], [1, 5], [2, 109], [3, 8193],
    [6, 3], [7, 107], [9, 1], [9, 0x80000000], [10, 3], [11, 16], [12, 1000000001],
    [13, 1], [14, 1], [15, 1], [26, 0x80000000], [27, 1]]) {
    const p = packet(); p.words[index] = value;
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /header/, `word ${index}=${value}`);
  }
  for (const version of [1, 2, 3]) {
    const p = packet(); p.floats[0] = version;
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /header/);
  }
});

test('metric identity is exact f32 and rejects nonnormal, nonfinite or mismatched metrics', () => {
  for (const index of [4, 5, 8]) {
    for (const value of [0, -0, 2 ** -149, NaN, Infinity, -Infinity, -.1, .9]) {
      const p = packet(); p.floats[index] = value;
      assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /header/);
    }
    const p = packet(); p.words[index]++;
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /header/);
  }
  const p = packet();
  const sameF32Pitch = options.pitch + 1e-12;
  assert.equal(Math.fround(sameF32Pitch), Math.fround(options.pitch));
  assert.equal(decodeSparseGlassGpuFeedback(p.data, { ...options, pitch: sameF32Pitch }).nodeCount, 27);
});

test('producer configuration and packet length are mandatory and bounded', () => {
  const p = packet();
  assert.throws(() => decodeSparseGlassGpuFeedback(p.data), /configuration/);
  for (const [key, values] of Object.entries({ tileCapacity: [0, 2049, 1.5], nodeCapacity: [0, 1048577, NaN],
    referenceCapacity: [0, 3, 32769], tileCells: [1, 17, 2.5], maxParticles: [-1, 8193, 1.5],
    pitch: [0, 2 ** -149, Infinity, '0.013'] })) {
    for (const value of values) assert.throws(() => decodeSparseGlassGpuFeedback(p.data, { ...options, [key]: value }), /configuration/);
  }
  for (const geometry of [undefined, { influenceM: .1, radiusM: .04 },
    { influenceM: 1.1, radiusM: .04 }, { influenceM: 2 ** -149, radiusM: 0 },
    { influenceM: .5, radiusM: .5 }, { influenceM: .5, radiusM: Infinity }]) {
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, { ...options, geometry }), /configuration/);
  }
  for (const data of [new ArrayBuffer(112), new ArrayBuffer(128), new ArrayBuffer(136), new Uint32Array(33)]) {
    assert.throws(() => decodeSparseGlassGpuFeedback(data, options), /buffer/);
  }
  assert.throws(() => decodeSparseGlassGpuFeedback(p.data, { ...options, maxParticles: 1 }), /header/);
});

test('root and sticky surface flags reject even plausible completed publications', () => {
  for (const index of [28, 29]) for (const value of [1, 0x80000000, 0xffffffff]) {
    const p = packet(); p.words[index] = value;
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /rejected/);
  }
});

test('node, tile and visited counters must independently match completion', () => {
  for (const index of [30, 31, 32]) for (const delta of [-1, 1]) {
    const p = packet(); p.words[index] += delta;
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /incomplete/);
  }
  for (const [index, value] of [[2, 26], [12, 53], [12, 0], [12, 243]]) {
    const p = packet(); p.words[index] = value;
    p.words[30] = p.words[2]; p.words[32] = p.words[12];
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /counters/);
  }
});

test('empty success requires zero particles, nodes and visits; nonempty requires particles and references', () => {
  for (const [index, value] of [[2, 27], [3, 1], [12, 27]]) {
    const p = packet(true); p.words[index] = value;
    p.words[30] = p.words[2]; p.words[32] = p.words[12];
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /counters/);
  }
  const p = packet(); p.words[3] = 0;
  assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /counters/);
  assert.equal(decodeSparseGlassGpuFeedback(packet(true).data, { ...options, maxParticles: 0 }).nodeCount, 0);
});

test('shared pose rejects malformed position, quaternion, padding and compensated clock', () => {
  for (const [index, value] of [[16, NaN], [17, Infinity], [18, 4097], [19, 1], [20, .01], [23, 0],
    [24, -1], [24, 1e31], [25, .001], [25, NaN], [26, 1], [27, 1]]) {
    const p = packet(); p.floats[index] = value;
    assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options));
  }
  const p = packet(); p.floats[24] = 0; p.floats[25] = -(2 ** -149);
  assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /clock/);
  const bound = Math.fround(2 * 2 ** -23);
  p.floats[24] = 2; p.floats[25] = bound;
  assert.equal(decodeSparseGlassGpuFeedback(p.data, options).clock, 2 + bound);
  p.words[25]++;
  assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /clock/);
  p.floats[24] = 0; p.floats[25] = Math.fround(1e-30);
  assert.equal(decodeSparseGlassGpuFeedback(p.data, options).clock, Math.fround(1e-30));
  p.words[25]++;
  assert.throws(() => decodeSparseGlassGpuFeedback(p.data, options), /clock/);
});

test('dense 112-byte models retain shared pose, signed iso and geometric clock semantics', () => {
  assert.equal(GLASS_FEEDBACK_BYTES, 112);
  assert.deepEqual(GLASS_FEEDBACK_OFFSETS, { header: 0, pose: 32, root: 80, surface: 84 });
  for (const model of [1, 2]) {
    const data = new ArrayBuffer(112), floats = new Float32Array(data), words = new Uint32Array(data);
    floats.set([model, 1, 3, 3, 3, model === 1 ? .5 : -.01, 1, 0]);
    floats.set(packet().floats.subarray(16, 28), 8); words[22] = 27;
    const before = data.slice(0);
    assert.deepEqual(decodeGlassGpuFeedback(data, { expectedModel: model }), {
      ...decodePublishedGlassPose(floats.subarray(8, 20), { geometric: model === 2 }), nodeCount: 27,
    });
    assert.deepEqual(data, before);
    floats[16] = Math.fround(1e31); floats[17] = 0;
    if (model === 1) assert.equal(decodeGlassGpuFeedback(data).clock, Math.fround(1e31));
    else assert.throws(() => decodeGlassGpuFeedback(data, { expectedModel: 2 }), /clock/);
  }
  assert.throws(() => decodePublishedGlassPose(new Float32Array(11)), /pose/);
});
