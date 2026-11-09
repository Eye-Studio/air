import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { budgetSampleCount, budgetStratum, selectIndirectStrata,
  indirectSampleWeight, createIndirectSampleBudgetWGSL } from '../engine/render/indirect-sample-budget.mjs';

test('deterministic vectors include signed pixels and wrapping u32 arithmetic', () => {
  const vectors = [
    [[0, 0], 0, 3],
    [[-2, -1], 0, 2],
    [[37, 53], 19, 3],
    [[-1, -2], 0xffffffff, 1],
    [[-0x80000000, 0x7fffffff], 0x80000000, 0],
    [[123, -456], 987654321, 0],
  ];
  for (const [pixel, tick, rotation] of vectors) {
    assert.deepEqual(selectIndirectStrata(pixel, tick, 1), [rotation]);
    assert.deepEqual(selectIndirectStrata(pixel, tick, 2), [rotation, (rotation + 2) & 3]);
    assert.deepEqual(selectIndirectStrata(pixel, tick), [0, 1, 2, 3]);
    assert.deepEqual(selectIndirectStrata(pixel, tick, 2), selectIndirectStrata(pixel, tick, 2));
  }
  assert.equal(budgetSampleCount(), 4);
  assert.equal(indirectSampleWeight(), 0.25);
  assert.equal(createIndirectSampleBudgetWGSL(), createIndirectSampleBudgetWGSL(4));
});

test('strict integer contracts reject coercion, invalid counts, lanes and ticks', () => {
  for (const count of [null, true, false, '2', 0, -1, 3, 8, 1.5, NaN, Infinity, {}, 2n]) {
    for (const fn of [budgetSampleCount, indirectSampleWeight, createIndirectSampleBudgetWGSL])
      assert.throws(() => fn(count), /count/);
    assert.throws(() => selectIndirectStrata([0, 0], 0, count), /count/);
  }
  for (const pixel of [null, [], [0], [0, 0, 0], [, 0], [0, ,],
    new Int32Array(2), [true, 0], ['1', 0], [0.5, 0], [NaN, 0],
    [-0x80000001, 0], [0x80000000, 0]])
    assert.throws(() => budgetStratum(pixel, 0, 0), /pixel/);
  for (const tick of [-1, 0x100000000, 0.5, '0', true, null, NaN, Infinity])
    assert.throws(() => budgetStratum([0, 0], tick, 0), /tick/);
  for (const count of [1, 2, 4]) {
    for (const lane of [-1, count, 0.5, '0', true, null, undefined, NaN, Infinity])
      assert.throws(() => budgetStratum([0, 0], 0, lane, count), /lane/);
    assert.equal(indirectSampleWeight(count), 1 / count);
  }
});

// This evaluates only the emitted integer-expression subset as JS. It is a
// CPU consistency check, not a WGSL compiler, pipeline or GPU execution test.
function evaluateEmittedIntegerHelper(source) {
  const functions = source.slice(source.indexOf('fn '))
    .replace(/>>/g, '>>>')
    .replace(/fn (\w+)\(([^)]*)\) -> u32/g, (_, name, params) =>
      `function ${name}(${params.replace(/: (?:u32|vec2i)/g, '')})`)
    .replace(/bitcast<u32>\(pixel\.([xy])\)/g, (_, axis) => `(pixel[${axis === 'x' ? 0 : 1}] >>> 0)`)
    .replace(/x = (.+) \* (0x[\da-f]+)u;/g, 'x = Math.imul($1, $2) >>> 0;')
    .replace(/\bvar\b/g, 'let').replace(/\b(0x[\da-f]+|\d+)u\b/g, '$1');
  return new Function(functions + '\nreturn budgetStratum;')();
}

test('emitted helpers match CPU indices, are binding-free and preserve default identity', () => {
  for (const count of [1, 2, 4]) {
    const source = createIndirectSampleBudgetWGSL(count);
    assert.match(source, new RegExp(`BUDGET_SAMPLE_COUNT: u32 = ${count}u;`));
    assert.match(source, new RegExp(`BUDGET_SAMPLE_WEIGHT: f32 = ${indirectSampleWeight(count).toFixed(2).replace('.', '\\.')};`));
    assert.match(source, /fn budgetStratum\(pixel: vec2i, tick: u32, lane: u32\) -> u32/);
    assert.doesNotMatch(source, /@|pathMixBits|pathCosineSample|texture|storage|uniform/);
    if (count === 4) {
      assert.doesNotMatch(source, /budgetMix|bitcast/);
      assert.match(source, /\{\s*return lane;\s*\}/);
    } else assert.doesNotMatch(source, /0\.25/);
    const emitted = evaluateEmittedIntegerHelper(source);
    for (let tick = 0; tick < 8; tick++) {
      for (let y = -8; y < 8; y++) for (let x = -8; x < 8; x++) {
        for (let lane = 0; lane < count; lane++)
          assert.equal(emitted([x, y], tick, lane), budgetStratum([x, y], tick, lane, count));
      }
    }
    for (const pixel of [[-0x80000000, 0x7fffffff], [-1, -1]])
      for (const tick of [0, 0x80000000, 0xffffffff])
        for (let lane = 0; lane < count; lane++)
          assert.equal(emitted(pixel, tick, lane), budgetStratum(pixel, tick, lane, count));
  }
});

test('exhaustive finite pixel/tick grid is balanced, opposite and energy-normalized', () => {
  for (const count of [1, 2, 4]) {
    if (count < 4) assert.notEqual(count * 0.25, count * indirectSampleWeight(count),
      'negative control: fixed four-ray weight must lose energy at reduced budgets');
    const histogram = [0, 0, 0, 0];
    let estimates = 0, keys = 0;
    const bandRadiance = [0, 1, 4, 11];
    for (let tick = 0; tick < 16; tick++) {
      for (let y = -32; y < 32; y++) for (let x = -32; x < 32; x++) {
        const selected = selectIndirectStrata([x, y], tick, count);
        assert.equal(new Set(selected).size, count);
        if (count === 2) assert.equal((selected[1] - selected[0] + 4) % 4, 2);
        let constantEnergy = 0;
        for (const index of selected) {
          assert.ok(index >= 0 && index < 4);
          histogram[index]++;
          constantEnergy += indirectSampleWeight(count);
          estimates += bandRadiance[index] * indirectSampleWeight(count);
        }
        assert.equal(constantEnergy, 1);
        keys++;
      }
    }
    for (const hits of histogram) assert.ok(Math.abs(hits / (keys * count) - 0.25) < 0.006,
      `count ${count}: ${histogram}`);
    assert.ok(Math.abs(estimates / keys - 4) < 0.06);
    if (count === 4) assert.deepEqual(histogram, [keys, keys, keys, keys]);
  }
});

// F64 analytic reference to the current within-band sampler, NOT f32/GPU
// trigonometric parity. Uniform disk r^2 and phi lift to PDF cos(theta)/pi.
function pathMix(value) {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}
function cosineDirection(pixel, tick, index) {
  const seed = pathMix(pixel[0]) ^ pathMix((pixel[1] + 0x9e3779b9) >>> 0)
    ^ pathMix((tick + 0x85ebca6b) >>> 0) ^ pathMix((index + 0xc2b2ae35) >>> 0);
  const r2 = (index + (pathMix(seed) >>> 8) / 16777216) / 4;
  const phi = (pathMix(seed ^ 0x68bc21eb) >>> 8) / 16777216 * 2 * Math.PI;
  return [Math.sqrt(r2) * Math.cos(phi), Math.sqrt(r2) * Math.sin(phi), Math.sqrt(1 - r2)];
}

test('cosine-hemisphere area and energy moments retain full radial support', () => {
  const source = readFileSync(new URL('../shaders/webgpu/ray-shading.js', import.meta.url), 'utf8');
  assert.match(source, /let r2 = \(f32\(index\) \+ xi\.x\) \* 0\.25;/);
  assert.match(source, /sqrt\(1\.0 - r2\)/);
  for (const count of [1, 2, 4]) {
    const moments = Array(8).fill(0);
    let keys = 0;
    for (let tick = 0; tick < 16; tick++) {
      for (let py = -32; py < 32; py++) for (let px = -32; px < 32; px++) {
        for (const index of selectIndirectStrata([px, py], tick, count)) {
          const [x, y, z] = cosineDirection([px, py], tick, index);
          const r2 = x * x + y * y;
          assert.ok(z >= 0 && Math.abs(r2 + z * z - 1) < 1e-14);
          const values = [x, y, z, z * z, r2, r2 * r2, x * x, Number(r2 < 0.25)];
          values.forEach((value, i) => { moments[i] += value * indirectSampleWeight(count); });
        }
        keys++;
      }
    }
    const expected = [0, 0, 2 / 3, 1 / 2, 1 / 2, 1 / 3, 1 / 4, 1 / 4];
    expected.forEach((value, i) => assert.ok(Math.abs(moments[i] / keys - value) < 0.008,
      `count ${count} moment ${i}: ${moments[i] / keys} versus ${value}`));
  }
  // A finite deterministic grid does not certify IID randomness, all inputs,
  // temporal convergence, narrow-doorway variance, image quality or GPU cost.
});
