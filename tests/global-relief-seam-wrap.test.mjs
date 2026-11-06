import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { RELIEF_WRAP_FAST_PATH } from '../tools/relief-wrap-capture.mjs';

function actualBody() {
  const scope = { window: { EngineShaderChunks: {} } };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), scope);
  const wgsl = scope.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  const match = wgsl.match(/fn globalReliefWrapX\(cx: i32, width: i32\) -> i32 \{([\s\S]*?)\n\}/);
  assert.ok(match, 'Actual shared WGSL wrap helper');
  return match[1];
}

// Only this scalar helper is executed as JS; no copy of its algorithm lives here.
function executable(body, observeRemainder = false) {
  if (observeRemainder) {
    body = body.replace(/\(-1 - cx\) % width/g, 'remainder(-1 - cx, width)')
      .replace(/cx % width/g, 'remainder(cx, width)');
    assert.ok(!body.includes('%'), 'Every remainder operation must be observed');
  }
  return new Function('cx', 'width', 'remainder', body);
}

function oracle(x, width) {
  const w = BigInt(width);
  return Number((BigInt(x) % w + w) % w);
}

test('actual longitude wrap matches an independent integer oracle including signed extremes', () => {
  const wrap = executable(actualBody());
  for (const width of [1, 2, 3, 72, 360, 2160, 4320, 1073741824, 2147483647]) {
    const cases = [-2147483648, -2147483647, -2 * width - 1, -width - 1,
      -width, -1, 0, 1, width - 1, width, width + 1, 2147483646, 2147483647];
    let state = 0x12345678;
    for (let i = 0; i < 512; i++) { state = (Math.imul(state, 1664525) + 1013904223) | 0; cases.push(state); }
    for (const x of cases.filter(x => x >= -2147483648 && x <= 2147483647)) {
      assert.equal(wrap(x, width), oracle(x, width), `${x}/${width}`);
    }
  }
});

test('every actual remainder input is nonnegative even under unsigned backend lowering', () => {
  const wrap = executable(actualBody(), true);
  const observed = [];
  const remainder = (x, width) => {
    assert.ok(x >= 0 && Number.isInteger(x) && x <= 2147483647, `Negative or overflowing operand ${x}`);
    observed.push(x);
    return Number(BigInt.asUintN(32, BigInt(x)) % BigInt(width));
  };
  for (const width of [2, 3, 2160, 4320]) {
    for (const x of [-2147483648, -width - 1, -width, -1, 0, 1, width, 2147483647]) {
      assert.equal(wrap(x, width, remainder), oracle(x, width));
    }
  }
  assert.ok(observed.includes(2147483647), 'Minimum signed input exercises the overflow-safe complement');
});

test('the prior negative-remainder helper fails the reproduced backend control', () => {
  const old = executable('var v = cx % width; if (v < 0) { v = v + width; } return v;', true);
  const unsigned = (x, width) => Number(BigInt.asUintN(32, BigInt(x)) % BigInt(width));
  assert.equal(old(-1, 2160, unsigned), 1695, 'Actual Vulkan before-fix observation');
  assert.notEqual(old(-1, 2160, unsigned), 2159);
  assert.equal(executable(actualBody(), true)(-1, 2160, unsigned), 2159);
});

test('ordinary indexes and one-period seam neighbors execute no remainder', () => {
  const wrap = executable(actualBody(), true);
  const forbidden = () => assert.fail('Common longitude neighbor must not divide');
  for (const width of [1, 2, 2160, 4320, 2147483647]) {
    const cases = [-width, -1, 0, width - 1, width, width + 1, 2 * width - 1];
    for (const cx of cases.filter(x => x >= -width && x < 2 * width && x <= 2147483647)) {
      assert.equal(wrap(cx, width, forbidden), oracle(cx, width));
    }
  }
});

test('shared generated WGSL retains the measured guard and original seam fallback', () => {
  const normalize = text => text.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
  assert.equal(normalize(actualBody()), normalize(RELIEF_WRAP_FAST_PATH + `
    if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
    return cx % width;
  `));
});
