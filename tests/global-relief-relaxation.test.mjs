import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), scope);
const wgsl = scope.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
const start = wgsl.indexOf('fn intersectGlobalReliefDistance('), open = wgsl.indexOf('{', start);
let depth = 1, end = open + 1;
while (depth && end < wgsl.length) {
  if (wgsl[end] === '{') depth++;
  if (wgsl[end] === '}') depth--;
  end++;
}
assert.equal(depth, 0);
const body = wgsl.slice(open, end);
const steps = Number(wgsl.match(/GLOBAL_RELIEF_MAX_STEPS: i32 = (\d+);/)[1]);
const omega = Number(wgsl.match(/GLOBAL_RELIEF_OVERRELAX: f32 = ([\d.]+);/)[1]);

// Execute the actual scalar WGSL loop as JS, not a separately maintained
// algorithm copy. Geometry/float32 behavior remains a real-GPU acceptance gate.
function trace(field, { L = 1, maxT = 10, relaxed = omega, budget = steps, unsafe = false, directional = false, reduceDirectional = false } = {}) {
  let calls = 0;
  let source = body;
  const certificate = 'if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0';
  assert.ok(source.includes(certificate), 'negative control must mutate the actual certificate');
  if (unsafe) source = source.replace(certificate, 'if (false && !retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0');
  if (reduceDirectional) source = source.replace('&& trace.w < 0.5', '');
  const context = {
    GLOBAL_RELIEF_MAX_STEPS: budget, GLOBAL_RELIEF_OVERRELAX: relaxed,
    globalRelief: [directional ? 3 : 1, 1, 2, 2, -12000, 10000, L],
    globalReliefEnabled: () => true, uGravityBodyRadius: () => 6371000,
    intersectGravityBodyShellRange: () => ({ x: 0, y: maxT }),
    globalReliefField: t => { calls++; return field(t); },
    globalReliefTraceSample: t => { calls++; return { x: field(t), y: L, z: 1e30, w: directional ? 1 : 0 }; },
    globalReliefNormal: () => 1, vec4f: (t, normal = 0) => ({ t, normal }),
    min: Math.min, max: Math.max, abs: Math.abs, length: Math.abs,
    clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
    select: (a, b, condition) => condition ? b : a,
    normalize: x => x, uCamPos: () => 1, uBodyCenter: () => 0, uCameraHeight: () => 0,
    cross: () => (6371000 - 12000) * .1, sqrt: Math.sqrt,
  };
  vm.runInNewContext(`function intersectGlobalRelief(ro, rd, minT, maxT) ${source}
    result=intersectGlobalRelief(0,1,0,${maxT});`, context);
  return { t: context.result, calls };
}

test('certified enlarged steps find the first thin surface; unsafe mutation skips it', () => {
  const field = t => Math.min(Math.abs(t - 1.05) - .05, 5 - t);
  assert.ok(Math.abs(trace(field).t - 1) < 1e-9);
  assert.ok(trace(field, { unsafe: true }).t > 4, 'negative control must miss first surface');
});

test('inside-solid rays retain the first exit instead of accepting an enlarged crossing', () => {
  assert.ok(Math.abs(trace(t => t - 2).t - 2) < 1e-9);
});

test('ray-direction rate is never reduced as a spatial gradient; mutant skips a thin ridge', () => {
  const ridge = t => t <= 3 ? 4.8 - 2 * t : -1.2 + 2 * (t - 3);
  const safe = trace(ridge, { L: 2.01, directional: true });
  assert.ok(Math.abs(safe.t - 2.4) < .05);
  assert.equal(trace(ridge, { L: 2.01, directional: true, reduceDirectional: true }).t, -1);
});

test('grazing conservative bound converges within budget with fewer field evaluations', () => {
  const root = 730000, field = t => (root - t) * .3;
  const actual = trace(field, { L: 5, maxT: 1e6 });
  const reference = trace(field, { L: 5, maxT: 1e6, relaxed: 1, budget: 384 });
  const old = trace(field, { L: 5, maxT: 1e6, relaxed: 1, budget: 96 });
  assert.equal(old.t, -1);
  assert.ok(actual.t > 0 && Math.abs(actual.t - root) < 3);
  assert.ok(Math.abs(reference.t - root) < 3);
  assert.ok(actual.calls < reference.calls * .8);
});

test('an all-positive interval remains a miss; work stays bounded', () => {
  const result = trace(() => 1, { maxT: 1000 });
  assert.equal(result.t, -1);
  assert.ok(result.calls <= steps + 1);
});
