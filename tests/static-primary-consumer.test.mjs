import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('glass');
const source = h.ray.createRayProGBufferLoadWGSL();
const fn = h.builder.functionRange(source, 'loadPrimaryHit').text;

test('static primary does not inherit UVs from the overwritten scalar hit', () => {
  const expression = fn.match(/select\(h3.xy, vec2f\(0.0\), (.+)\),/)[1];
  const evaluate = new Function('h2', 'rigid',
    `return ${expression.replace(/i32\(/g, 'Math.trunc(')};`);
  for (const bits of [0, 1, 2, 4, 8, 16, 64, 80, 128, 129, 130, 144, 192]) {
    const rigid = (bits & 64) !== 0;
    assert.equal(evaluate({ b: bits }, rigid), rigid || bits === 128 || bits === 129, `flags ${bits}`);
  }
});

test('actual loader consumes static material without stale fourth-target values', () => {
  const body = fn.slice(fn.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const');
  const execute = new Function('textureLoad', 'gbufHit0', 'gbufHit1', 'gbufHit2', 'gbufHit3',
    'unpackHitFlags', 'proRasterRigidFlag', 'select', 'clamp', 'vec3f', 'vec2f', 'Hit', 'pixel', body);
  const layers = [{ w: 378035168, xyz: [0, 1, 0] }, { xyz: [.2, .3, .4], w: .6 },
    { r: .3, g: 2, b: 128, a: -1 }, { xy: [999, -999] }];
  const result = execute(i => layers[i], 0, 1, 2, 3,
    bits => ({ x: bits & 1, y: (bits >> 1) & 1, z: (bits >> 2) & 1, w: (bits >> 3) & 1 }),
    bits => (bits & 64) !== 0, (a, b, condition) => condition ? b : a,
    (x, lo, hi) => Math.min(hi, Math.max(lo, x)), x => [x, x, x], x => [x, x],
    (...values) => values, [0, 0]);
  assert.deepEqual(result, [378035168, [0, 1, 0], [.2, .3, .4], .6, .3, 2,
    0, 0, 0, 0, [0, 0], -1]);
});

const validator = process.env.AIR_WGSL_VALIDATOR || 'native/target/debug/wgsl-validate.exe';
test('shared consumer compiles through native Naga', { skip: !existsSync(validator) }, () => {
  const header = h.ray.createRayHeaderWGSL(32, true).match(/struct Hit\s*\{[\s\S]*?\};/)[0];
  const common = h.ray.createRayProGBufferCommonWGSL();
  const flags = h.builder.functionRange(common, 'unpackHitFlags').text;
  const bindings = [0, 1, 2, 3].map(i => `@group(0) @binding(${i}) var gbufHit${i}: texture_storage_2d<rgba32float, read>;`).join('\n');
  const wgsl = header + flags + bindings + source + `
@group(0) @binding(4) var<storage,read_write> result:array<vec4f>;
@compute @workgroup_size(1) fn main(){let hit=loadPrimaryHit(vec2i(0));result[0]=vec4f(hit.uv,hit.t,hit.emission);}`;
  const output = spawnSync(validator, [], { input: wgsl, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(output.error); assert.equal(output.status, 0, output.stderr + output.stdout);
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
