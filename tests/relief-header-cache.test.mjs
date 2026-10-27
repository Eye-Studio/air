import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createReliefHeaderCacheCandidate } from './helpers/relief-header-cache-candidate.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), context);
const original = context.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
const source = createReliefHeaderCacheCandidate(original);
const declaration = source.match(/var<private> globalReliefHeaderState: i32 = (\d+);/);
assert.ok(declaration, 'cache must be invocation-private, never workgroup/storage state');
const begin = source.indexOf('fn globalReliefEnabled() -> bool {');
const open = source.indexOf('{', begin);
let end = open + 1, depth = 1;
while (depth && end < source.length) {
  if (source[end] === '{') depth++;
  if (source[end] === '}') depth--;
  end++;
}
assert.equal(depth, 0);
const body = source.slice(open, end);

test('compile-cost candidate is OFF in the ordinary renderer and fails closed on policy drift', () => {
  assert.doesNotMatch(original, /globalReliefHeaderState/);
  assert.throws(() => createReliefHeaderCacheCandidate(source), /policy changed/);
  assert.throws(() => createReliefHeaderCacheCandidate(original.replace('return globalReliefHeaderOk();', 'return true;')), /policy changed/);
  assert.throws(() => createReliefHeaderCacheCandidate(original.replace('var<storage, read> globalRelief', 'var<storage, read_write> globalRelief')), /policy changed/);
});

test('actual WGSL policy validates once per invocation for BOTH valid and invalid headers', () => {
  for (const valid of [true, false]) {
    let checks = 0;
    const scope = { globalReliefHeaderState: Number(declaration[1]),
      globalReliefHeaderOk: () => { checks++; return valid; },
      select: (a, b, condition) => condition ? b : a };
    vm.runInNewContext(`function enabled() ${body}
      result = Array.from({length: 64}, () => enabled());`, scope);
    assert.ok(scope.result.every(value => value === valid));
    assert.equal(checks, 1);
    assert.equal(scope.globalReliefHeaderState, valid ? 1 : -1);
  }
});

test('new invocation revalidates changed storage generations; no cached ray/height data', () => {
  for (const valid of [true, false, true, false]) {
    let checks = 0;
    const scope = { globalReliefHeaderState: Number(declaration[1]),
      globalReliefHeaderOk: () => { checks++; return valid; },
      select: (a, b, condition) => condition ? b : a };
    vm.runInNewContext(`function enabled() ${body}; result=enabled();`, scope);
    assert.equal(scope.result, valid);
    assert.equal(checks, 1);
  }
  assert.doesNotMatch(body, /globalReliefField|globalReliefTraceSample|intersectGlobalRelief|pointHeightSample/);
});
