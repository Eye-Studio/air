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
  'floor', 'ceil', 'fract', 'round', 'trunc', 'sign', 'sqrt', 'inverseSqrt', 'all',
  'any', 'bitcast', 'array', 'arrayLength', 'f32', 'i32', 'u32', 'vec2f', 'vec3f', 'vec4f',
  'vec2i', 'vec3i', 'vec4i', 'vec2u', 'vec3u', 'vec4u', 'ldexp', 'pow', 'exp', 'log',
]);

function loadFactories() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-liquid.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-liquid-film.js', import.meta.url), 'utf8'), context);
  return context.window;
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

test('classic film factory exports IIFE chunk and does not consume bulk liquidField', () => {
  const windowObj = loadFactories();
  assert.equal(typeof windowObj.EngineRayLiquidFilm.createRayLiquidFilmWGSL, 'function');
  const film = windowObj.EngineRayLiquidFilm.createRayLiquidFilmWGSL();
  const dense = windowObj.EngineShaderChunks.webgpuRay.createRayLiquidWGSL();
  assert.doesNotMatch(film, /var<storage/);
  assert.doesNotMatch(film, /liquidField\b/);
  assert.match(film, /arrayLength\(&liquidFilmField\)/);
  assert.match(film, /fn filmLiquidSample\(p: vec3f\) -> vec4f/);
  assert.match(film, /fn filmLiquidContains\(p: vec3f\) -> i32/);
  assert.match(film, /fn filmLiquidFieldIntersectAfter\(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxWork: u32, knownOrigin: bool\) -> LiquidFieldHit/);
  assert.match(film, /fn filmLiquidFieldIntersect\(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxWork: u32\) -> LiquidFieldHit/);
  assert.match(film, /return filmLiquidFieldIntersectAfter\(ro, rd, tMin, tMax, maxWork, false\)/);
  assert.doesNotMatch(film, /fn liquidQuadraticRoots\(/);
  assert.doesNotMatch(film, /fn liquidFinite\(/);
  assert.doesNotMatch(film, /struct LiquidFieldHit/);
  assert.match(film, /liquidQuadraticRoots\(/);
  assert.match(dense, /fn liquidQuadraticRoots\(/);
});

test('model4 header, lattice, work bound and miss/exhaust/invalid contracts are present', () => {
  const film = loadFactories().EngineRayLiquidFilm.createRayLiquidFilmWGSL();
  assert.match(film, /filmU32Lane\(h0, 0u\) != 4u/);
  assert.match(film, /FILM_HDR_VEC4: u32 = 8u/);
  assert.match(film, /FILM_MAX_WORK: u32 = 65536u/);
  assert.match(film, /maxWork < 1u \|\| maxWork > FILM_MAX_WORK/);
  assert.match(film, /pitch \* f32\(tile \* tileCells \+ local\)/);
  assert.match(film, /bitcast<vec4u>/);
  assert.match(film, /bitcast<vec4i>/);
  assert.match(film, /nodeStart \+ hdr\.nodesPerTile > hdr\.nodeCapacity/);
  assert.match(film, /hdr\.tileCount == 0u\) \{ return liquidMissHit\(\); \}/);
  assert.match(film, /return liquidExhaustedHit\(\)/);
  assert.match(film, /return liquidInvalidHit\(\)/);
  assert.match(film, /if \(!filmChargeWork\(&work, maxWork\)\) \{ return liquidExhaustedHit\(\); \}/);
  assert.match(film, /Scan sorted tiles with ray 2D AABB prune/);
  assert.match(film, /Never evaluate all cells of all tiles/);
  assert.match(film, /vec3f\(0\.0, -1\.0, 0\.0\)/);
  assert.match(film, /Geometry normals use bilinear corner H only; ignore stored analytic slopes/);
  assert.match(film, /Known-origin excludes only the starting boundary root/);
  assert.match(film, /knownOrigin && t == 0\.0/);
  assert.match(film, /Identically contained in the graph is not a certified medium flip/);
  assert.match(film, /dot\(rd, outward\) < 0\.0/);
  assert.match(film, /Not GPU\/visual acceptance/);
  assert.doesNotMatch(film, /sphere.?trac/i);
  assert.doesNotMatch(film, /bounding-?cylinder/i);
  assert.doesNotMatch(film, /fixed-step/);
  assert.doesNotMatch(film, /liquidField\b/);
});

test('sample/contains contracts distinguish invalid, outside zero-height and occupancy', () => {
  const film = loadFactories().EngineRayLiquidFilm.createRayLiquidFilmWGSL();
  assert.match(film, /return vec4f\(0\.0, 0\.0, 0\.0, 1\.0\)/);
  assert.match(film, /hdr\.ok == 0u\) \{ return vec4f\(0\.0\); \}/);
  assert.match(film, /hdr\.tileCount == 0u\) \{ return 0; \}/);
  assert.match(film, /p\.y > hdr\.floorY && p\.y < top\) \{/);
  assert.match(film, /p\.x == bounds\.lo\.x && filmFindTile/);
  assert.match(film, /p\.y == hdr\.floorY \|\| p\.y == top\) \{ return 2; \}/);
  assert.match(film, /sampled\.w != 1\.0\) \{ return -1; \}/);
  assert.match(film, /!\(height > 0\.0\)\) \{ return 0; \}/);
});

test('publicationGuard is opt-in and default keeps standalone directory validation', () => {
  const factory = loadFactories().EngineRayLiquidFilm.createRayLiquidFilmWGSL;
  const def = factory();
  const guarded = factory({ publicationGuard: true });
  assert.match(def, /Standalone witness has no external admission certificate/);
  assert.match(def, /for \(var tileIndex = 0u; tileIndex < hdr\.tileCount; tileIndex\+\+\)/);
  assert.match(def, /if \(!filmValidateTile\(hdr, tileIndex\)\) \{ return vec4f\(0\.0\); \}/);
  assert.doesNotMatch(def, /filmPublicationAdmitted/);
  assert.match(guarded, /if \(!filmPublicationAdmitted\(\)\) \{ return vec4f\(0\.0\); \}/);
  assert.match(guarded, /if \(!filmPublicationAdmitted\(\)\) \{ return liquidInvalidHit\(\); \}/);
  assert.match(guarded, /if \(!filmPublicationAdmitted\(\)\) \{ return -1; \}/);
  assert.match(guarded, /Guarded immutable publication skips full-directory revalidation/);
  assert.doesNotMatch(guarded, /Standalone witness has no external admission certificate/);
  assert.doesNotMatch(guarded, /for \(var tileIndex = 0u; tileIndex < hdr\.tileCount; tileIndex\+\+\) \{\s+if \(!filmValidateTile\(hdr, tileIndex\)\) \{ return vec4f/);
});

test('composed WGSL has no reserved identifiers and resolves dense plus film references', () => {
  const windowObj = loadFactories();
  const film = windowObj.EngineRayLiquidFilm.createRayLiquidFilmWGSL();
  const composed = `${windowObj.EngineShaderChunks.webgpuRay.createRayLiquidWGSL()}\n${film}`;
  for (const name of identifiers(film)) {
    assert.equal(RESERVED.has(name), false, `reserved identifier ${name}`);
  }
  assert.deepEqual(unresolvedCalls(composed), []);
  assert.ok(definedFns(composed).has('filmLiquidFieldIntersect'));
  assert.ok(definedFns(composed).has('filmLiquidSample'));
  assert.ok(definedFns(composed).has('liquidQuadraticRoots'));
  const probe = `@group(0) @binding(0) var<storage, read> liquidFilmField: array<vec4f>;
${composed}
@compute @workgroup_size(1)
fn filmContractEntry() {
  let hit = filmLiquidFieldIntersect(vec3f(0.0), vec3f(0.0, -1.0, 0.0), 0.0, 4.0, 64u);
  let field = filmLiquidSample(vec3f(0.0));
  let side = filmLiquidContains(vec3f(0.0, 0.1, 0.0));
  _ = hit.valid + u32(field.w) + u32(side);
}
`;
  assert.deepEqual(unresolvedCalls(probe), []);
  const guarded = windowObj.EngineRayLiquidFilm.createRayLiquidFilmWGSL({ publicationGuard: true });
  const guardedProbe = `@group(0) @binding(0) var<storage, read> liquidFilmField: array<vec4f>;
fn filmPublicationAdmitted() -> bool { return true; }
${windowObj.EngineShaderChunks.webgpuRay.createRayLiquidWGSL()}
${guarded}
`;
  assert.deepEqual(unresolvedCalls(guardedProbe), []);
});
