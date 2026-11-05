// CPU reference and shared-chunk source contract only; no WGSL compilation/GPU execution.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const seeds = [3.1, 11.3, 27.7, 9.7];
const scale = 1 / 16777216;
const view = new DataView(new ArrayBuffer(4));

function floatBits(value) {
  const rounded = Math.fround(value);
  view.setFloat32(0, rounded === 0 ? 0 : rounded, true);
  return view.getUint32(0, true);
}

function referenceWord(point) {
  const [x, y, z] = point.map(floatBits);
  let h = Math.imul(x, 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ y, 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ z, 0xc2b2ae35) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function referenceHash(point) {
  return Math.fround(Math.fround(referenceWord(point) >>> 8) * scale);
}

function loadStars() {
  const context = { window: { EngineShaderChunks: {} } };
  const filename = new URL('../shaders/webgpu/ray-stars.js', import.meta.url);
  vm.runInNewContext(readFileSync(filename, 'utf8'), context, { filename: filename.pathname });
  const create = context.window.EngineShaderChunks.webgpuRay?.createRayStarsWGSL;
  assert.equal(typeof create, 'function', 'shared stars factory must be registered');
  const source = create();
  assert.equal(typeof source, 'string');
  return source;
}

const wgsl = loadStars();
const compact = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
const hashContract = compact(`
  let bits = bitcast<vec3u>(select(p, vec3f(0.0), p == vec3f(0.0)));
  var h = bits.x * 0x9e3779b9u;
  h = (h ^ bits.y) * 0x85ebca6bu;
  h = (h ^ bits.z) * 0xc2b2ae35u;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  h = h ^ (h >> 16u);
  return f32(h >> 8u) * (1.0 / 16777216.0);
`);

function assertHashContract(source) {
  const matches = [...source.matchAll(/fn\s+starHash\s*\(\s*p\s*:\s*vec3f\s*\)\s*->\s*f32\s*\{([^{}]*)\}/g)];
  assert.equal(matches.length, 1, 'exactly one non-nested starHash definition');
  assert.equal(compact(matches[0][1]), hashContract, 'integer operations, zero normalization and 24-bit conversion contract');
}

test('shared WGSL factory preserves the complete integer starHash source contract (not GPU)', () => {
  assertHashContract(wgsl);
  const calls = [...wgsl.matchAll(/starHash\(vec3f\(cell,\s*([\d.]+)\)\)/g)].map(match => Number(match[1]));
  assert.deepEqual(calls, seeds, 'all production seed channels remain wired to the shared helper');
});

test('source contract rejects missing zero normalization, changed mixing and wrong truncation', () => {
  for (const mutant of [
    wgsl.replace('select(p, vec3f(0.0), p == vec3f(0.0))', 'p'),
    wgsl.replace('0x85ebca6bu', '0x85ebca6au'),
    wgsl.replace('f32(h >> 8u)', 'f32(h >> 7u)'),
  ]) {
    assert.notEqual(mutant, wgsl, 'mutation must actually change the loaded source');
    assert.throws(() => assertHashContract(mutant), assert.AssertionError);
  }
});

// Frozen using separate BigInt modulo-2^32 arithmetic, not the imul reference above.
const goldens = [
  [[0, 0], [3571291576, 544290625, 2884547295, 2173749994], [13950357, 2126135, 11267762, 8491210]],
  [[-1, -1], [4287436609, 4246124604, 2845178952, 1749405933], [16747799, 16586424, 11113980, 6833616]],
  [[-170, 169], [4226036889, 613589123, 3737827841, 877305934], [16507956, 2396832, 14600890, 3426976]],
  [[169, -170], [3400075838, 519698465, 1347712775, 3301182877], [13281546, 2030072, 5264503, 12895245]],
  [[1.25, -2.5], [3477346467, 4081241900, 1927147512, 3396051271], [13583384, 15942351, 7527919, 13265825]],
  [[16777217, -16777217], [997681057, 10119885, 2749878080, 1134005797], [3897191, 39530, 10741711, 4429710]],
];

test('CPU reference matches fixed full-word and 24-bit goldens for every seed', () => {
  for (const [cell, words, mantissas] of goldens) {
    seeds.forEach((seed, i) => {
      const point = [...cell, seed];
      assert.equal(referenceWord(point), words[i], `word ${point}`);
      assert.equal(referenceHash(point), mantissas[i] * scale, `fraction ${point}`);
    });
  }
});

test('CPU bitcast uses float32 bits rather than integer conversion or float64 input bits', () => {
  assert.deepEqual(seeds.map(floatBits), [0x40466666, 0x4134cccd, 0x41dd999a, 0x411b3333]);
  assert.equal(floatBits(-1.25), 0xbfa00000);
  assert.equal(floatBits(16777217), 0x4b800000);
  for (const seed of seeds) {
    const point = [16777217, -16777217, seed];
    assert.equal(referenceWord(point), referenceWord(point.map(Math.fround)));
    assert.notEqual(referenceWord([0, 0, seed]), referenceWord([0, 0, Math.trunc(seed)]));
  }
});

test('CPU reference normalizes signed zero independently in all three float32 lanes', () => {
  assert.equal(floatBits(-0), 0);
  assert.equal(floatBits(-Number.MIN_VALUE), 0, 'normalize after rounding to float32');
  for (let mask = 0; mask < 8; mask++) {
    assert.equal(referenceWord([0, 0, 0].map((_, i) => mask & (1 << i) ? -0 : 0)), 0);
  }
  for (const seed of seeds) {
    for (const x of [0, -0]) for (const y of [0, -0]) {
      assert.equal(referenceWord([x, y, seed]), referenceWord([0, 0, seed]));
    }
    assert.notEqual(referenceWord([-1, 2, seed]), referenceWord([1, 2, seed]));
  }
});

test('CPU reference stays on the float32 24-bit lattice in [0, 1)', () => {
  for (let x = -170; x <= 170; x += 5) for (let y = -170; y <= 170; y += 7) {
    for (const seed of seeds) {
      const value = referenceHash([x, y, seed]);
      assert.ok(Number.isFinite(value) && value >= 0 && value < 1);
      assert.equal(Math.fround(value), value);
      assert.ok(Number.isInteger(value / scale));
    }
  }
});

test('CPU deterministic distribution smoke per seed (not GPU or statistical-quality proof)', () => {
  const count = 128 * 128;
  for (const seed of seeds) {
    const bins = new Array(16).fill(0);
    let sum = 0;
    let bright = 0;
    let big = 0;
    for (let x = -64; x < 64; x++) for (let y = -64; y < 64; y++) {
      const value = referenceHash([x, y, seed]);
      bins[Math.floor(value * bins.length)]++;
      sum += value;
      bright += value >= Math.fround(0.976) ? 1 : 0;
      big += value >= Math.fround(0.996) ? 1 : 0;
    }
    assert.ok(sum / count > 0.48 && sum / count < 0.52, `seed ${seed}: mean ${sum / count}`);
    assert.ok(bins.every(n => n > 800 && n < 1250), `seed ${seed}: bins ${bins}`);
    assert.ok(bright / count > 0.017 && bright / count < 0.032, `seed ${seed}: bright ${bright}`);
    assert.ok(big / count > 0.002 && big / count < 0.007, `seed ${seed}: big ${big}`);
  }
});
