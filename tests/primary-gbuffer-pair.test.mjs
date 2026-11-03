import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePrimaryGBufferPair as analyze } from '../engine/render/primary-gbuffer-pair.mjs';

function fixture(width = 1, height = 1, byteOffset = 0) {
  const allocate = stride => new Uint8Array(new ArrayBuffer(stride * height + byteOffset + 7), byteOffset, stride * height).fill(0xff);
  const planes = Array.from({ length: 4 }, (_, p) => {
    const bytesPerRow = Math.ceil(width * (p ? 8 : 16) / 256) * 256;
    return { format: p ? 'rgba16float' : 'rgba32float', bytesPerRow,
      candidate: allocate(bytesPerRow), canonical: allocate(bytesPerRow) };
  });
  const seed = { bytesPerRow: planes[0].bytesPerRow, data: allocate(planes[0].bytesPerRow) };
  const input = { width, height, planes, seed };
  for (let i = 0; i < width * height; i++) {
    put(input, 'seed', 0, i, [0, 0, 0, -1]);
    for (const side of ['candidate', 'canonical']) for (let p = 0; p < 4; p++) {
      put(input, side, p, i, p ? [0, 0, 0, 0] : [1, 0, 0, 2]);
    }
  }
  return input;
}

// Half-plane fixture values are raw stored words, not rounded JS floats.
function put(input, side, p, pixel, values) {
  const row = side === 'seed' ? input.seed : input.planes[p];
  const bytes = side === 'seed' ? row.data : row[side];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wordBytes = p ? 2 : 4;
  const offset = Math.floor(pixel / input.width) * row.bytesPerRow + pixel % input.width * wordBytes * 4;
  values.forEach((v, c) => p ? view.setUint16(offset + c * 2, v, true) : view.setFloat32(offset + c * 4, v, true));
}

test('padded rows and unaligned byteOffset are respected without mutation or universal PASS', () => {
  const input = fixture(2, 2, 3);
  const before = input.planes.map(p => [p.candidate.slice(), p.canonical.slice()]);
  put(input, 'seed', 0, 3, [1, 0, 0, 5]);
  const r = analyze(input);
  assert.equal(r.seedPositivePixels, 1);
  assert.equal(r.matchedHitPixels, 4);
  assert.equal(r.matchedValidNormalPixels, 4);
  assert.equal(r.maxNormalAngleDegrees, 0);
  assert.equal(r.maxDepthAbsolute, 0);
  assert.equal(r.unequalStoredWords, 0);
  assert.equal(r.exact, true);
  assert.equal('status' in r, false);
  input.planes.forEach((p, i) => {
    assert.deepEqual(p.candidate, before[i][0]);
    assert.deepEqual(p.canonical, before[i][1]);
    assert.deepEqual(r.planes[i].maxAbsolute, [0, 0, 0, 0]);
  });
});

test('hit masks, matched depth and normal errors are independent metrics', () => {
  const input = fixture(2, 2);
  put(input, 'candidate', 0, 0, [0, 3, 0, 5]);
  put(input, 'candidate', 0, 1, [0, 0, 0, -1]);
  put(input, 'canonical', 0, 2, [0, 0, 0, 0]);
  for (const side of ['candidate', 'canonical']) put(input, side, 0, 3, [0, 0, 0, -1]);
  const r = analyze(input);
  assert.equal(r.hitMissMismatches, 2);
  assert.equal(r.candidateOnlyHitPixels, 1);
  assert.equal(r.canonicalOnlyHitPixels, 1);
  assert.equal(r.matchedHitPixels, 1);
  assert.equal(r.matchedMissPixels, 1);
  assert.equal(r.maxDepthAbsolute, 3);
  assert.deepEqual(r.worstDepthPixel, { x: 0, y: 0, candidate: 5, canonical: 2, absolute: 3 });
  assert.equal(r.maxNormalAngleDegrees, 90);
});

test('exact categorical values, half subnormals and signed-zero words are distinguished', () => {
  const input = fixture();
  put(input, 'candidate', 2, 0, [1, 0x8000, 0x3c00, 0x4000]);
  const r = analyze(input);
  assert.equal(r.flagsMismatches, 1);
  assert.equal(r.sphereIdMismatches, 1);
  assert.equal(r.categoricalMismatches, 1);
  assert.deepEqual(r.planes[2].maxAbsolute, [2 ** -24, 0, 1, 2]);
  assert.deepEqual(r.planes[2].unequalStoredWordsByComponent, [1, 1, 1, 1]);
  assert.equal(r.planes[2].unequalStoredWords, 4);
  assert.equal(r.unequalStoredWords, 4);
  assert.equal(r.exact, false);
});

test('zero-length normals cannot masquerade as valid normal matches', () => {
  const input = fixture();
  put(input, 'candidate', 0, 0, [0, 0, 0, 2]);
  const r = analyze(input);
  assert.equal(r.invalidNormalPixels, 1);
  assert.equal(r.matchedValidNormalPixels, 0);
  assert.equal(r.maxNormalAngleDegrees, null);
});

test('nonfinite values and omitted all-channel sentinel writes reject in every plane and side', () => {
  for (let p = 0; p < 4; p++) for (const side of ['candidate', 'canonical']) {
    for (let c = 0; c < 4; c++) for (const poison of (p ? [0x7e00, 0x7c00, 0xfc00] : [NaN, Infinity, -Infinity])) {
      const input = fixture(), values = p ? [0, 0, 0, 0] : [1, 0, 0, 2];
      values[c] = poison;
      put(input, side, p, 0, values);
      assert.throws(() => analyze(input), /Nonfinite/);
    }
    const input = fixture();
    put(input, side, p, 0, Array(4).fill(p ? 0xfbff : -65504));
    assert.throws(() => analyze(input), /Sentinel/);
  }
});

test('seed witness counts positives independently; UNKNOWN is valid, corrupt seed rejects', () => {
  const input = fixture(2);
  for (let i = 0; i < 2; i++) for (const side of ['candidate', 'canonical']) put(input, side, 0, i, [0, 0, 0, -1]);
  put(input, 'seed', 0, 1, [0, 0, 0, 1e12]);
  assert.equal(analyze(input).seedPositivePixels, 1);
  assert.equal(analyze(input).matchedHitPixels, 0);
  for (let c = 0; c < 4; c++) for (const v of [NaN, Infinity, -Infinity]) {
    const bad = fixture(), values = [0, 0, 0, -1];
    values[c] = v;
    put(bad, 'seed', 0, 0, values);
    assert.throws(() => analyze(bad), /Nonfinite/);
  }
  put(input, 'seed', 0, 1, [0, 0, 0, 1.01e12]);
  assert.throws(() => analyze(input), /seed distance/);
  put(input, 'seed', 0, 1, Array(4).fill(-65504));
  assert.throws(() => analyze(input), /Sentinel/);
});

test('bounds, formats, row alignment, truncated views and missing seed reject', () => {
  for (const patch of [{ width: 0 }, { height: -1 }, { width: 1.5 }, { height: NaN },
    { width: 524289 }, { width: 1024, height: 513 }, { planes: [] }, { seed: null }]) {
    assert.throws(() => analyze({ ...fixture(), ...patch }));
  }
  for (const target of ['seed', 0, 1, 2, 3]) for (const stride of [0, 16, 255, 257, Infinity, Number.MAX_SAFE_INTEGER]) {
    const input = fixture();
    (target === 'seed' ? input.seed : input.planes[target]).bytesPerRow = stride;
    assert.throws(() => analyze(input));
  }
  for (let p = 0; p < 4; p++) {
    const badFormat = fixture();
    badFormat.planes[p].format = p ? 'rgba32float' : 'rgba16float';
    assert.throws(() => analyze(badFormat), /format/);
    for (const side of ['candidate', 'canonical']) for (const data of [[], new Uint16Array(256), new Uint8Array(255)]) {
      const input = fixture(); input.planes[p][side] = data;
      assert.throws(() => analyze(input));
    }
  }
  const input = fixture(); input.seed.data = new Uint8Array(255);
  assert.throws(() => analyze(input));
});
