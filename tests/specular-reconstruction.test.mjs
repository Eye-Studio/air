import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packSpecularReconstructionParams as pack,
  SPECULAR_RECONSTRUCTION_ABI as ABI,
  createSpecularReconstructionWGSL } from '../shaders/webgpu/specular-reconstruction.mjs';
import { buildSpecularReconstructionFixture } from '../tools/specular-reconstruction-fixture.mjs';
import { assertSpecularReconstructionCoverage as assertCoverage,
  SPECULAR_RECONSTRUCTION_CASE_NAMES } from '../tools/specular-reconstruction-coverage.mjs';

test('coverage names derive from builder; gate is deterministic and does not mutate', () => {
  const fixture = buildSpecularReconstructionFixture();
  assert.deepEqual(SPECULAR_RECONSTRUCTION_CASE_NAMES, fixture.cases.map(c => c.name));
  const before = JSON.stringify(fixture);
  assert.equal(assertCoverage(fixture), 30);
  assert.equal(assertCoverage(JSON.parse(before)), 30);
  assert.equal(JSON.stringify(fixture), before);
});

test('coverage rejects empty, missing, duplicate, unknown and reordered-first cases', () => {
  for (const value of [undefined, null, {}, { cases: [] }, { cases: Array(30) }]) {
    assert.throws(() => assertCoverage(value), /coverage/);
  }
  for (const mutate of [
    f => f.cases.pop(), f => f.cases.push(f.cases[0]),
    f => { f.cases[1] = structuredClone(f.cases[0]); },
    f => { f.cases[1].name = 'unknown-case'; },
    f => { [f.cases[0], f.cases[1]] = [f.cases[1], f.cases[0]]; },
  ]) {
    const f = buildSpecularReconstructionFixture();
    mutate(f);
    assert.throws(() => assertCoverage(f), /coverage/);
  }
  const f = buildSpecularReconstructionFixture();
  [f.cases[1], f.cases[2]] = [f.cases[2], f.cases[1]];
  assert.equal(assertCoverage(f), 30, 'Only first case order is required');
});

test('coverage rejects malformed dimensions and out-of-target views', () => {
  for (const [key, values] of [
    ['target', [[0, 3], [3, -1], [65536, 1], [9, 9], [NaN, 3], [3.5, 3]]],
    ['viewOrigin', [[-1, 0], [1, 0], [Infinity, 0]]],
    ['viewSize', [[0, 3], [4, 3], [3, 4], [1.5, 3]]],
    ['coarseSize', [[1, 2], [2, 3], [0, 2]]],
  ]) {
    for (const value of [...values, [], [1], [1, 2, 3], Array(2), null, new Uint32Array([2, 2])]) {
      const f = buildSpecularReconstructionFixture();
      f.cases[0][key] = value;
      assert.throws(() => assertCoverage(f), /coverage/, key);
    }
  }
});

test('coverage rejects missing, short, long and sparse input/expected arrays', () => {
  for (const key of ['params', 'radiance', 'hit', 'color', 'material', 'sampleTags',
    'admission', 'expectedRadiance', 'expectedRepair']) {
    for (const mutate of [
      c => { delete c[key]; }, c => c[key].pop(), c => c[key].push(0),
      c => { delete c[key][0]; }, c => { c[key] = { length: c[key].length }; },
    ]) {
      const f = buildSpecularReconstructionFixture();
      mutate(f.cases[0]);
      assert.throws(() => assertCoverage(f), /coverage/, key);
    }
  }
});

test('uniform ABI: exact little-endian 64 bytes, thresholds and nonce', () => {
  const bytes = pack({ origin: [5, 9], size: [13, 17], nonce: 0xffffffff,
    normalCosine: 0.75, minimumRoughness: 0.125, relativeDepth: 0.25,
    absoluteDepth: 2, reflectivityTolerance: 0.5, roughnessTolerance: 1 });
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes.length, ABI.uniformBytes);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.deepEqual([0, 4, 8, 12].map(i => v.getUint32(i, true)), [5, 9, 13, 17]);
  assert.deepEqual([16, 20, 24, 28, 32, 36].map(i => v.getFloat32(i, true)),
    [0.75, 0.125, 0.25, 2, 0.5, 1]);
  assert.equal(v.getUint32(48, true), 0xffffffff);
  for (const i of [40, 44, 52, 56, 60]) assert.equal(v.getUint32(i, true), 0);
  assert.notEqual(pack({ size: [1, 1], nonce: 1 }).buffer, bytes.buffer);
});

test('packing rejects sparse, unbounded, malformed rectangles and nonce', () => {
  const valid = { size: [1, 1], nonce: 1 };
  for (const key of ['origin', 'size']) {
    for (const value of [[], [1], [1, 2, 3], Array(2), [1, ,], [NaN, 1],
      [Infinity, 1], [-1, 1], [0.5, 1], [65536, 1], new Uint32Array([1, 1]), null]) {
      assert.throws(() => pack({ ...valid, [key]: value }), RangeError, `${key}: ${value}`);
    }
  }
  assert.throws(() => pack({ ...valid, size: [0, 1] }), RangeError);
  assert.throws(() => pack({ ...valid, origin: [65535, 0] }), RangeError);
  assert.doesNotThrow(() => pack({ origin: [65534, 0], size: [1, 65535], nonce: 0xffffffff }));
  for (const nonce of [undefined, 0, -1, 1.5, NaN, Infinity, 0x100000000, '1', null]) {
    assert.throws(() => pack({ ...valid, nonce }), RangeError);
  }
  assert.throws(() => pack(), RangeError);
});

test('packing bounds each finite threshold independently', () => {
  for (const key of ['normalCosine', 'minimumRoughness', 'relativeDepth',
    'reflectivityTolerance', 'roughnessTolerance', 'absoluteDepth']) {
    const max = key === 'absoluteDepth' ? 10000 : 1;
    for (const value of [-1, max + 1, Infinity, -Infinity, NaN, '0', null]) {
      assert.throws(() => pack({ size: [1, 1], nonce: 1, [key]: value }), RangeError);
    }
    for (const value of [0, max]) assert.doesNotThrow(() => pack({ size: [1, 1], nonce: 1, [key]: value }));
  }
});

test('source contract: typed bindings, same-frame safety and unmixed radiance', () => {
  const code = createSpecularReconstructionWGSL().replace(/\/\/[^\n]*/g, '');
  const bindings = [...code.matchAll(/@binding\((\d)\)\s+var(?:<uniform>)?\s+(\w+):\s*([^;]+);/g)];
  assert.deepEqual(bindings.map(m => Number(m[1])), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(bindings.map(m => m[3]), ['SpecularReconstructionParams',
    ...Array(4).fill('texture_2d<f32>'), ...Array(2).fill('texture_2d<u32>'),
    'texture_storage_2d<rgba32float, write>', 'texture_storage_2d<r32uint, write>']);
  assert.match(code, /@compute @workgroup_size\(8,8\)\s*fn reconstructSpecular/);
  assert.match(code, /textureLoad\(sampleCompletion,[^\n]+== recon\.epoch\.x/);
  assert.match(code, /textureLoad\(cellAdmission,[^\n]+!= recon\.epoch\.x/);
  assert.ok(code.indexOf('if(all(phase') < code.indexOf('if(mat.z !='));
  assert.match(code, /reconWrite\(pixel,radiance.rgb,true\)/);
  assert.match(code, /sum\+=radiance.rgb\*weight/);
  assert.doesNotMatch(code, /color\.rgb|color\.xyz|textureSample|toneMap|exposure|history/i);
  assert.match(code, /select\(-1\.0,1\.0,valid\)/);
  assert.match(code, /select\(1u,0u,valid\)/);
});

test('fixture is bounded, deterministic and JSON-safe with outside-view poison expectations', () => {
  const fixture = buildSpecularReconstructionFixture();
  assert.deepEqual(JSON.parse(JSON.stringify(fixture)), fixture);
  assert.deepEqual(buildSpecularReconstructionFixture(), fixture);
  assert.equal(fixture.code, createSpecularReconstructionWGSL());
  assert.deepEqual(fixture.abi, ABI);
  assert.equal(fixture.cases.length, 30);
  assert.equal(new Set(fixture.cases.map(c => c.name)).size, fixture.cases.length);
  for (const c of fixture.cases) {
    const [W, H] = c.target, [ox, oy] = c.viewOrigin, [w, h] = c.viewSize;
    assert.ok(W * H <= 64, c.name);
    assert.deepEqual(c.coarseSize, [Math.ceil(w / 2), Math.ceil(h / 2)]);
    const params = pack({ origin: c.viewOrigin, size: c.viewSize, nonce: 73 });
    const view = new DataView(params.buffer);
    if (c.name === 'invalid-zero-nonce') view.setUint32(48, 0, true);
    if (c.name === 'invalid-reserved-epoch') view.setUint32(52, 1, true);
    assert.deepEqual(c.params, [...params]);
    const n = c.coarseSize[0] * c.coarseSize[1];
    for (const key of ['radiance', 'sampleTags', 'admission']) assert.equal(c[key].length, n * (key === 'radiance' ? 4 : 1));
    for (const key of ['hit', 'color', 'material', 'expectedRadiance']) assert.equal(c[key].length, W * H * 4);
    assert.equal(c.expectedRepair.length, W * H);
    for (const key of ['sampleTags', 'admission', 'params']) {
      assert.ok(c[key].every(v => Number.isInteger(v) && v >= 0 && v <= (key === 'params' ? 255 : 0xffffffff)));
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, rgba = c.expectedRadiance.slice(i * 4, i * 4 + 4);
      if (x < ox || y < oy || x >= ox + w || y >= oy + h) {
        assert.equal(c.expectedRepair[i], 0xffffffff);
        assert.deepEqual(rgba, [null, null, null, null]);
      } else if (c.expectedRepair[i] === 1) assert.deepEqual(rgba, [0, 0, 0, -1]);
      else {
        assert.equal(c.expectedRepair[i], 0);
        assert.equal(rgba[3], 1);
        assert.ok(rgba.every(Number.isFinite));
      }
    }
  }
});

test('hand-known patterns discriminate certificates, anchors, HDR, fallback and base color', () => {
  const cases = new Map(buildSpecularReconstructionFixture().cases.map(c => [c.name, c]));
  const repaired = name => cases.get(name).expectedRepair.flatMap((v, i) => v === 1 ? [i] : []);
  assert.deepEqual(repaired('unknown-certificate'), [1, 3, 4]);
  assert.deepEqual(repaired('stale-certificate'), [1, 3, 4]);
  for (const name of ['unknown-sample-tag', 'stale-sample-tag', 'invalid-radiance-alpha', 'nonfinite-radiance-f32-overflow']) {
    assert.deepEqual(repaired(name), [4, 5, 7, 8]);
  }
  for (const name of ['character-native-anchors', 'sharp-native-anchors', 'unknown-native-anchors', 'glass-native-anchors']) {
    assert.deepEqual(repaired(name), [1, 3, 4, 5, 7]);
  }
  for (const name of ['primary-id-edge', 'fractional-id', 'unknown-id', 'depth-edge', 'normal-edge',
    'roughness-edge', 'reflectivity-edge', 'emissive-fallback', 'flags-edge']) assert.deepEqual(repaired(name), [4]);
  assert.deepEqual(cases.get('linear-gradient').expectedRadiance.slice(16, 20), [10, 14, 18, 1]);
  assert.deepEqual(cases.get('constant-hdr').expectedRadiance, cases.get('base-color-is-not-reflected-signal').expectedRadiance);
  assert.notDeepEqual(cases.get('constant-hdr').color, cases.get('base-color-is-not-reflected-signal').color);
  for (const name of ['no-reflectivity-zero', 'primary-miss-zero']) {
    assert.deepEqual(repaired(name), []);
    assert.deepEqual(cases.get(name).expectedRadiance, Array.from({ length: 9 }, () => [0, 0, 0, 1]).flat());
  }
  assert.equal(new Float32Array([cases.get('nonfinite-radiance-f32-overflow').radiance[12]])[0], Infinity);
});

test('valid black is complete signal; invalid epoch words require every pixel repaired', () => {
  const cases = new Map(buildSpecularReconstructionFixture().cases.map(c => [c.name, c]));
  const black = cases.get('valid-black-radiance');
  assert.deepEqual(black.radiance, Array.from({ length: 4 }, () => [0, 0, 0, 1]).flat());
  assert.deepEqual(black.sampleTags, [73, 73, 73, 73]);
  assert.deepEqual(black.admission, [73, 73, 73, 73]);
  assert.deepEqual(black.expectedRepair, [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(black.expectedRadiance, Array.from({ length: 9 }, () => [0, 0, 0, 1]).flat());
  const baseline = cases.get('constant-hdr');
  for (const [name, offset, value] of [
    ['invalid-zero-nonce', 48, 0], ['invalid-reserved-epoch', 52, 1],
  ]) {
    const c = cases.get(name);
    const bytes = Uint8Array.from(c.params);
    assert.equal(bytes.length, 64);
    assert.equal(new DataView(bytes.buffer).getUint32(offset, true), value);
    bytes.set(baseline.params.slice(offset, offset + 4), offset);
    assert.deepEqual([...bytes], baseline.params, 'Only the intended epoch word changes');
    for (const key of ['radiance', 'hit', 'color', 'material', 'sampleTags', 'admission']) {
      assert.deepEqual(c[key], baseline[key], key);
    }
    assert.deepEqual(c.expectedRepair, [1, 1, 1, 1, 1, 1, 1, 1, 1]);
    assert.deepEqual(c.expectedRadiance, Array.from({ length: 9 }, () => [0, 0, 0, -1]).flat());
  }
});

test('actual Naga parses and validates generated WGSL (no GPU execution)', () => {
  const executable = process.env.AIR_WGSL_VALIDATE || fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
  const result = spawnSync(executable, [], { input: createSpecularReconstructionWGSL(), encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /PASS Naga/);
});
