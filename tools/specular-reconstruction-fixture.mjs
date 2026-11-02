import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  SPECULAR_RECONSTRUCTION_ABI,
  packSpecularReconstructionParams,
  createSpecularReconstructionWGSL,
} from '../shaders/webgpu/specular-reconstruction.mjs';

const NONCE = 73;
const HDR = [4, 8, 16, 1];
const linear = (x, y) => [4 + 2 * x + 4 * y, 8 + 4 * x + 2 * y, 16 + x + y, 1];
const repeat = (n, value) => Array.from({ length: n }, () => value).flat();

function makeCase(name, { target = [3, 3], origin = [0, 0], size = [3, 3], gradient = false,
  repairs = [] } = {}) {
  const [W, H] = target, [w, h] = size;
  const coarseSize = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const expectedRadiance = Array(W * H * 4).fill(null);
  const expectedRepair = Array(W * H).fill(0xffffffff);
  const c = { name, target, viewOrigin: origin, viewSize: size, coarseSize,
    params: [...packSpecularReconstructionParams({ origin, size, nonce: NONCE })],
    radiance: [], hit: repeat(W * H, [0, 0, 1, 10]),
    color: repeat(W * H, [0.125, 0.25, 0.5, 0.5]),
    material: repeat(W * H, [0.5, 0, 0, 7]),
    sampleTags: Array(coarseSize[0] * coarseSize[1]).fill(NONCE),
    admission: Array(coarseSize[0] * coarseSize[1]).fill(NONCE),
    expectedRadiance, expectedRepair };
  for (let y = 0; y < coarseSize[1]; y++) {
    for (let x = 0; x < coarseSize[0]; x++) c.radiance.push(...(gradient ? linear(2 * x, 2 * y) : HDR));
  }
  // Independent analytical fields, not a CPU implementation of reconstruction.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y + origin[1]) * W + x + origin[0];
    expectedRepair[i] = 0;
    expectedRadiance.splice(4 * i, 4, ...(gradient ? linear(x, y) : HDR));
  }
  for (const [x, y] of repairs) expect(c, x, y, [0, 0, 0, -1], 1);
  return c;
}

function expect(c, x, y, rgba, mask = 0) {
  const i = (y + c.viewOrigin[1]) * c.target[0] + x + c.viewOrigin[0];
  c.expectedRepair[i] = mask;
  c.expectedRadiance.splice(i * 4, 4, ...rgba);
}

export function buildSpecularReconstructionFixture() {
  const cases = [makeCase('constant-hdr'), makeCase('linear-gradient', { gradient: true }),
    makeCase('offset-eye-odd', { target: [8, 6], origin: [3, 1], gradient: true }),
    makeCase('partial-even-edge', { target: [7, 5], origin: [2, 1], size: [4, 2],
      repairs: [[3, 0], [0, 1], [1, 1], [2, 1], [3, 1]] }),
    makeCase('single-pixel', { target: [4, 3], origin: [2, 1], size: [1, 1] })];
  // A 3x3 patch has four native anchors and five analytically known followers.
  const followers = [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]];
  for (const [label, value] of [['unknown', 0], ['stale', NONCE - 1]]) {
    const c = makeCase(`${label}-certificate`, { repairs: [[1, 0], [0, 1], [1, 1]] });
    c.admission[0] = value;
    cases.push(c);
    const s = makeCase(`${label}-sample-tag`, { repairs: [[1, 1], [2, 1], [1, 2], [2, 2]] });
    s.sampleTags[3] = value;
    cases.push(s);
  }
  const edges = [
    ['primary-id-edge', 'material', 3, 8],
    ['fractional-id', 'material', 3, 7.5],
    ['unknown-id', 'material', 3, -1],
    ['depth-edge', 'hit', 3, 11],
    ['normal-edge', 'hit', 0, 1],
    ['roughness-edge', 'material', 0, 0.75],
    ['reflectivity-edge', 'color', 3, 0.75],
    ['emissive-fallback', 'material', 1, 1],
    ['flags-edge', 'material', 2, 1],
  ];
  for (const [name, buffer, channel, value] of edges) {
    const c = makeCase(name, { repairs: [[1, 1]] });
    c[buffer][4 * 4 + channel] = value;
    cases.push(c);
  }
  for (const [name, channel, value] of [
    ['character-native-anchors', 2, 18], ['sharp-native-anchors', 0, 0],
    ['unknown-native-anchors', 3, -1], ['glass-native-anchors', 2, 4],
  ]) {
    const c = makeCase(name, { repairs: followers });
    for (let i = 0; i < 9; i++) c.material[4 * i + channel] = value;
    cases.push(c);
  }
  for (const [name, channel, value] of [
    ['invalid-radiance-alpha', 3, -1],
    // Finite JSON number overflowing f32 to +Infinity on upload.
    ['nonfinite-radiance-f32-overflow', 0, 1e39],
  ]) {
    const c = makeCase(name, { repairs: [[1, 1], [2, 1], [1, 2], [2, 2]] });
    c.radiance[3 * 4 + channel] = value;
    cases.push(c);
  }
  for (const [name, buffer, channel, value] of [
    ['no-reflectivity-zero', 'color', 3, 0], ['primary-miss-zero', 'hit', 3, -1],
  ]) {
    const c = makeCase(name);
    c.sampleTags.fill(0);
    c.admission.fill(0);
    for (let i = 0; i < 9; i++) {
      c[buffer][4 * i + channel] = value;
      expect(c, i % 3, Math.floor(i / 3), [0, 0, 0, 1]);
    }
    cases.push(c);
  }
  const base = makeCase('base-color-is-not-reflected-signal');
  for (let i = 0; i < 9; i++) base.color.splice(i * 4, 3, 100 + i, 200 + i, 300 + i);
  cases.push(base);
  const black = makeCase('valid-black-radiance');
  black.radiance = repeat(4, [0, 0, 0, 1]);
  black.expectedRadiance = repeat(9, [0, 0, 0, 1]);
  cases.push(black);
  for (const [name, offset, value] of [
    ['invalid-zero-nonce', 48, 0], ['invalid-reserved-epoch', 52, 1],
  ]) {
    const c = makeCase(name);
    const bytes = Uint8Array.from(c.params);
    new DataView(bytes.buffer).setUint32(offset, value, true);
    c.params = [...bytes];
    c.expectedRepair = [1, 1, 1, 1, 1, 1, 1, 1, 1];
    c.expectedRadiance = repeat(9, [0, 0, 0, -1]);
    cases.push(c);
  }
  return { code: createSpecularReconstructionWGSL(), abi: SPECULAR_RECONSTRUCTION_ABI, cases };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Fresh fixture output path required');
  writeFileSync(process.argv[2], JSON.stringify(buildSpecularReconstructionFixture()), { flag: 'wx' });
}
