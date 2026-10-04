import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const RESERVED = new Set([
  'alias', 'break', 'case', 'const', 'const_assert', 'continue', 'continuing', 'default',
  'diagnostic', 'discard', 'else', 'enable', 'false', 'fn', 'for', 'if', 'let', 'loop',
  'override', 'requires', 'return', 'struct', 'switch', 'true', 'var', 'while',
  'array', 'atomic', 'bool', 'f16', 'f32', 'f64', 'i32', 'i64', 'u32', 'ptr',
  'sampler', 'sampler_comparison', 'vec2', 'vec3', 'vec4', 'mat2x2', 'mat3x3', 'mat4x4',
  'bitcast', 'vec2f', 'vec3f', 'vec4f', 'vec2i', 'vec3i', 'vec4i', 'vec2u', 'vec3u', 'vec4u',
  'sample', 'texture', 'offset', 'type', 'as', 'from', 'import', 'package', 'interface',
  'new', 'null', 'private', 'public', 'super', 'this', 'self', 'static', 'class', 'match',
]);

const BUILTIN_CALLS = new Set([
  'if', 'for', 'while', 'switch', 'return', 'fn', 'let', 'var', 'const', 'break', 'continue',
  'select', 'discard', 'normalize', 'dot', 'cross', 'mix', 'clamp', 'min', 'max', 'abs',
  'floor', 'ceil', 'fract', 'round', 'trunc', 'sign', 'sqrt', 'inverseSqrt', 'all', 'all',
  'any', 'bitcast', 'array', 'arrayLength', 'f32', 'i32', 'u32', 'vec2f', 'vec3f', 'vec4f',
  'vec2i', 'vec3i', 'vec4i', 'vec2u', 'vec3u', 'vec4u', 'ldexp', 'pow', 'exp', 'log',
]);

function loadFactories() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-liquid.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-liquid-sparse.js', import.meta.url), 'utf8'), context);
  return context.window.EngineShaderChunks.webgpuRay;
}

function stripComments(source) {
  return source.replace(/\/\/[^\r\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function identifiers(source) {
  const text = stripComments(source);
  const names = [];
  for (const match of text.matchAll(/\b(?:fn|struct|const|var|let|override)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
    names.push(match[1]);
  }
  for (const match of text.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*:/g)) {
    names.push(match[1]);
  }
  return names;
}

function definedFns(source) {
  return new Set([...stripComments(source).matchAll(/\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)].map(m => m[1]));
}

function unresolvedCalls(source) {
  const text = stripComments(source);
  const defined = definedFns(source);
  for (const match of text.matchAll(/\bstruct\s+([A-Za-z_][A-Za-z0-9_]*)/g)) defined.add(match[1]);
  const unresolved = new Set();
  for (const match of text.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    if (text[match.index - 1] === '@') continue;
    const name = match[1];
    if (BUILTIN_CALLS.has(name) || defined.has(name)) continue;
    unresolved.add(name);
  }
  return [...unresolved].sort();
}

test('sparse liquid factory exports browser IIFE chunk and composes with dense helpers', () => {
  const ray = loadFactories();
  assert.equal(typeof ray.createRayLiquidWGSL, 'function');
  assert.equal(typeof ray.createRayLiquidSparseWGSL, 'function');
  const sparse = ray.createRayLiquidSparseWGSL();
  const dense = ray.createRayLiquidWGSL();
  assert.doesNotMatch(sparse, /var<storage/);
  assert.doesNotMatch(sparse, /liquidField:/);
  assert.match(sparse, /fn sparseLiquidFieldIntersect\(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxWork: u32\) -> LiquidFieldHit/);
  assert.match(sparse, /fn sparseLiquidSample\(p: vec3f\) -> vec2f/);
  assert.match(dense, /fn liquidThreeLinear\(/);
  assert.match(dense, /fn liquidSolveCubicSegment\(/);
  assert.doesNotMatch(sparse, /fn liquidThreeLinear\(/);
  assert.doesNotMatch(sparse, /fn liquidSolveCubicSegment\(/);
  assert.match(sparse, /liquidThreeLinear\(/);
  assert.match(sparse, /liquidSolveCubicSegment\(/);
});

test('packed v3 ABI, lattice, bounded DDA and invalid/exhaustion contracts are present', () => {
  const sparse = loadFactories().createRayLiquidSparseWGSL();
  assert.match(sparse, /sparseU32Lane\(h0, 0u\) != 3u/);
  assert.match(sparse, /SPARSE_HDR_VEC4: u32 = 8u/);
  assert.match(sparse, /SPARSE_MAX_WORK: u32 = 65536u/);
  assert.match(sparse, /pitch \* f32\(tile \* tileCells \+ local\)/);
  assert.match(sparse, /bitcast<vec4u>/);
  assert.match(sparse, /bitcast<vec4i>/);
  assert.match(sparse, /sorted by z, then y, then x|a\.z != b\.z/);
  assert.match(sparse, /sparseFindTile/);
  assert.match(sparse, /O\(log tiles\)/);
  assert.match(sparse, /Exact shared-face seams/);
  assert.match(sparse, /tile AABB/);
  assert.match(sparse, /d == 0\.0/);
  assert.match(sparse, /rdLen2 > 0\.0/);
  assert.match(sparse, /hdr\.tileCount == 0u\) \{ return liquidMissHit\(\); \}/);
  assert.match(sparse, /return liquidExhaustedHit\(\)/);
  assert.match(sparse, /sparseSameSignSkip/);
  assert.match(sparse, /above == 8u \|\| below == 8u/);
  assert.doesNotMatch(sparse, /sphere.?trac/i);
  assert.doesNotMatch(sparse, /fixed-step/);
  assert.match(sparse, /grazing\/tangency still share dense liquidSolveCubicSegment/);
  assert.match(sparse, /Not GPU\/visual acceptance/);
  assert.match(sparse, /unresolved rather than a certified hit or miss/);
  assert.doesNotMatch(sparse, /normalize\(rd/);
});

test('singleton exclusion requires identical endpoints and preserves uncertain intervals', () => {
  const sparse=loadFactories().createRayLiquidSparseWGSL();
  assert.match(sparse,/bitcast<u32>\(tHi\)==bitcast<u32>\(tLo\)/);
  assert.match(sparse,/if\(!singletonExcluded\)\{\s*if \(!\(span > 0.0\)\) \{ return liquidInvalidHit\(\); \}/);
  assert.match(sparse,/tBits!=0u && tBits<0x00800000u/);
  assert.match(sparse,/64.0\*1.17549435e-38/);
  assert.match(sparse,/abs\(sampled.x-iso\)>bound/);
});

test('composed WGSL has no reserved identifiers and resolves dense plus sparse references', () => {
  const ray = loadFactories();
  const sparse = ray.createRayLiquidSparseWGSL();
  const composed = `${ray.createRayLiquidWGSL()}\n${sparse}`;
  for (const name of identifiers(sparse)) {
    assert.equal(RESERVED.has(name), false, `reserved identifier ${name}`);
  }
  assert.deepEqual(unresolvedCalls(composed), []);
  assert.ok(definedFns(composed).has('sparseLiquidFieldIntersect'));
  assert.ok(definedFns(composed).has('sparseLiquidSample'));
  assert.ok(definedFns(composed).has('liquidThreeLinear'));
  const probe = `@group(0) @binding(0) var<storage, read> liquidField: array<vec4f>;
${composed}
@compute @workgroup_size(1)
fn sparseContractEntry() {
  let hit = sparseLiquidFieldIntersect(vec3f(0.0), vec3f(2.0, 0.0, 0.0), 0.0, 4.0, 64u);
  let field = sparseLiquidSample(vec3f(0.0));
  _ = hit.valid + u32(field.y);
}
`;
  assert.deepEqual(unresolvedCalls(probe), []);
  assert.match(probe, /sparseLiquidFieldIntersect\(/);
});
