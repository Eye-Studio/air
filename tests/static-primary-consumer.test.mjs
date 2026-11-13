import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('glass');
const source = h.ray.createRayProGBufferLoadWGSL();
const fn = h.builder.functionRange(source, 'loadPrimaryHit').text;

test('static primary does not inherit UVs from the overwritten scalar hit', () => {
  const expression = fn.match(/select\(h3.xy, vec2f\(0.0\), (.+)\),/)[1];
  const evaluate = new Function('h2', 'rigid',
    `return ${expression.replace(/i32\(/g, 'Math.trunc(')};`);
  for (const bits of [0, 1, 2, 4, 8, 16, 64, 80, 128]) {
    const rigid = (bits & 64) !== 0;
    assert.equal(evaluate({ b: bits }, rigid), rigid || bits === 128, `flags ${bits}`);
  }
});

test('static primary retains unlit albedo, material, metric depth and sphere identity', () => {
  assert.match(fn, /h0.w,\s+h0.xyz,/);
  assert.match(fn, /select\(h1.xyz, vec3f\(1.0\), rigid\)/);
  assert.match(fn, /select\(h1.w, 0.04, rigid\)/);
  assert.match(fn, /select\(h2.a, -1.0, rigid\)/);
  // Bit128 is not the legacy bit64 radiance/motion encoding.
  assert.equal((128 & 64) !== 0, false);
  for (const bit of [1, 2, 4, 8]) assert.equal(128 & bit, 0);
});
