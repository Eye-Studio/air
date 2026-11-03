import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), scope);
const wgsl = scope.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
const begin = wgsl.indexOf('fn intersectGlobalReliefDistance(');
const open = wgsl.indexOf('{', begin);
let depth = 1, end = open + 1;
while (depth && end < wgsl.length) {
  if (wgsl[end] === '{') depth++;
  if (wgsl[end] === '}') depth--;
  end++;
}
assert.equal(depth, 0);
const body = wgsl.slice(open, end);
const guard = 'if (!retryConservative && tNext == t) { return miss; }';
assert.ok(body.includes(guard));
const steps = Number(wgsl.match(/GLOBAL_RELIEF_MAX_STEPS: i32 = (\d+);/)[1]);
const omega = Number(wgsl.match(/GLOBAL_RELIEF_OVERRELAX: f32 = ([\d.]+);/)[1]);

// Execute the production scalar control flow with f32 distance addition.
// This isolates a loop fixed point, not GPU libm or planetary quality.
function run({ start = 4096, end = 8192, field = () => 1, bound = 100000,
  version = 3, original = false, nanLimit = false } = {}) {
  let calls = 0;
  const context = {
    GLOBAL_RELIEF_MAX_STEPS: steps, GLOBAL_RELIEF_OVERRELAX: omega,
    globalRelief: [version, 1, 2, 2, -12000, 10000, bound],
    globalReliefEnabled: () => true, uGravityBodyRadius: () => 6371000,
    intersectGravityBodyShellRange: () => ({ x: start, y: end }),
    globalReliefTraceSample: t => {
      calls++;
      return { x: Math.fround(field(t)), y: bound, z: nanLimit ? NaN : 1e30, w: 1 };
    },
    min: Math.min, max: Math.max, abs: Math.abs, length: Math.abs,
    clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
    select: (a, b, condition) => condition ? b : a,
    normalize: x => x, uCamPos: () => 1, uBodyCenter: () => 0, uCameraHeight: () => 0,
    cross: () => 0, sqrt: Math.sqrt, fround: Math.fround,
  };
  const source = (original ? body.replace(guard, '') : body)
    .replace('min(t + stepT, tExit)', 'min(fround(t + stepT), tExit)');
  vm.runInNewContext(`result = (function(ro, rd, minT, maxT) ${source})(0, 1, 0, ${end});`, context);
  return { value: context.result, calls };
}

test('stalled f32 relaxed step returns the original budget miss without repeated samples', () => {
  for (const version of [1, 3, 4]) for (const sign of [-1, 1]) {
    const input = { version, field: () => sign };
    const actual = run(input), original = run({ ...input, original: true });
    assert.equal(actual.value, original.value);
    assert.equal(actual.value, -1);
    assert.equal(actual.calls, 1);
    assert.equal(original.calls, (version >= 3 ? 1024 : steps) + 1);
  }
});

test('progressing roots, exits, tolerance hits and misses retain original results', () => {
  for (const bound of [1, 2, 5, 1000]) for (const root of [4096, 4100, 5000, 9000])
    for (const sign of [-1, 1]) {
      const input = { field: t => sign * (root - t), bound };
      const actual = run(input), original = run({ ...input, original: true });
      assert.equal(actual.value, original.value);
      assert.ok(actual.calls <= original.calls);
    }
});

test('NaN step is not mistaken for a repeated finite distance', () => {
  const input = { nanLimit: true };
  assert.deepEqual(run(input), run({ ...input, original: true }));
});

test('guard only handles the relaxed fixed point and precedes a repeated field read', () => {
  assert.ok(body.indexOf(guard) < body.indexOf('let nextTrace ='));
  assert.ok(body.indexOf(guard) > body.indexOf('var tNext ='));
  assert.doesNotMatch(body, /tNext\s*<=\s*t/);
});
