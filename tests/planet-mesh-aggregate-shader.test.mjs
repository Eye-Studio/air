import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { createPlanetMeshAggregateWGSL } from '../shaders/webgpu/planet-mesh-aggregate.mjs';
import { createPlanetMeshRaySceneWGSL } from '../shaders/webgpu/planet-mesh-ray-scene.mjs';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-character.js', import.meta.url), 'utf8'), scope);
const canonical = scope.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
function definition(source, name) {
  const begin = source.indexOf(`fn ${name}(`), open = source.indexOf('{', begin);
  assert.ok(begin >= 0 && open > begin);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0); return source.slice(begin, end);
}
function restoreAddresses(source) {
  for (const [base, original] of [['geometryBase', 'planetRayGeometry'], ['nodeBase', 'planetRayNodes'],
    ['descriptorBase', 'planetRayDescriptors']]) {
    source = source.replace(new RegExp('terrainPatch\\[' + base + ' \\+ \\(([^\\[\\]\\n]+)\\)\\]', 'g'),
      (_, index) => `${original}[${index}]`);
  }
  return source;
}

test('restoring only explicit aggregate addresses recovers canonical leaf and rebased top traversal', () => {
  const aggregate = createPlanetMeshAggregateWGSL(canonical, { terrainFloats: 16 });
  const scene = createPlanetMeshRaySceneWGSL(canonical);
  assert.equal(definition(aggregate, 'planetMeshLeafQueryTriangle'), definition(scene, 'planetMeshLeafQueryTriangle'));
  const leaf = restoreAddresses(definition(aggregate, 'planetMeshLeafQuery'))
    .replace('triBase: i32, geometryBase: i32, stopOnHit', 'triBase: i32, stopOnHit');
  assert.equal(leaf, definition(scene, 'planetMeshLeafQuery'));
  let top = restoreAddresses(definition(aggregate, 'planetMeshTopQuery'))
    .replace('triBase: i32, header: i32, stopOnHit', 'triBase: i32, stopOnHit');
  top = top.replace(`  let nodeBase = i32(terrainPatch[header+5]);
  let descriptorBase = i32(terrainPatch[header+6]);
  let geometryBase = i32(terrainPatch[header+7]);
`, '').replace('i32(planetRayDescriptors[m+4]), geometryBase, stopOnHit);',
    'i32(planetRayDescriptors[m+4]), stopOnHit);');
  assert.equal(top, definition(scene, 'planetMeshTopQuery'));
  assert.match(top, /fma\(rd, vec3f\(shift\), ro - offset\)/);
});

test('one-buffer projection has explicit per-call header and no extra storage declarations/private globals', () => {
  const source = createPlanetMeshAggregateWGSL(canonical, { terrainFloats: 16 });
  assert.doesNotMatch(source, /@binding|@group|var\s*<|\bplanetRay(?:Geometry|Nodes|Descriptors)\b/);
  assert.doesNotMatch(source, /fn planetMeshSceneQuery\(/);
  assert.match(definition(source, 'planetMeshAggregateQuery'), /maxDist: f32, header: i32, stopOnHit: bool/);
  assert.match(source, /planetMeshTopQuery\(ro,rd,maxDist,nodes,nodes\*8,header,stopOnHit\)/);
  assert.equal((source.match(/fn planetMeshLeafQueryTriangle\(/g) ?? []).length, 1);
});

test('source guard pins prefix, header schema, integer domains, reserved fields and view-region arithmetic', () => {
  const source = createPlanetMeshAggregateWGSL(canonical, { terrainFloats: 65 });
  const guard = definition(source, 'planetMeshAggregateQuery');
  assert.match(definition(source, 'planetAggregateInteger'), /value >= f32\(low\) && value <= f32\(high\) && floor\(value\) == value/);
  for (const line of [
    'let size = i32(min(arrayLength(&terrainPatch),16777215u));',
    'header < 65 || header > size-16 || header%64 != 0',
    'terrainPatch[header] != 638217.0 || terrainPatch[header+1] != 1.0',
    'terrainPatch[header+10] != 65.0 || terrainPatch[header+11] != f32(size)',
    'any(vec4f(terrainPatch[header+12],terrainPatch[header+13],terrainPatch[header+14],terrainPatch[header+15]) != vec4f(0.0))',
    'nodes != chunks*2-1 || nodeBase != header+16 || descriptorBase != nodeBase+nodes*8',
    'header != firstView+viewSlot*stride || geometryBase < header+stride',
    'geometryBase > firstView+3*stride || (geometryBase-firstView)%stride != 0',
    'geometryBase+geometryWords != size',
    'let firstView = ((65+63)/64)*64;', 'let stride = ((16+nodes*8+chunks*8+63)/64)*64;',
  ]) assert.ok(guard.includes(line), line);
  for (const [word, low, high] of [[2, 1, '16777215'], [3, 1, '8191'], [4, 1, '4096'],
    [5, 65, 'size'], [6, 65, 'size'], [7, 65, 'size'], [8, 1, 'size'], [9, 0, '2']]) {
    assert.ok(guard.includes(`!planetAggregateInteger(terrainPatch[header+${word}],${low},${high})`));
  }
  assert.equal((guard.match(/return miss;/g) ?? []).length, 3);
});

test('invalid prefix and broken canonical/projection anchors fail closed', () => {
  for (const terrainFloats of [0, -1, .5, 2 ** 24, NaN, Infinity, '16', undefined]) {
    assert.throws(() => createPlanetMeshAggregateWGSL(canonical, { terrainFloats }), /terrain prefix/);
  }
  for (const anchor of ['triBase: i32, stopOnHit: bool', '  var node = 0;',
    '      let t = triBase + tri * 16;', 'if (stopOnHit) { return hit.x; }']) {
    const query = definition(canonical, 'characterBvhQuery');
    assert.equal(query.split(anchor).length, 2);
    const changed = canonical.replace(query, query.replace(anchor, '/* broken */'));
    assert.throws(() => createPlanetMeshAggregateWGSL(changed, { terrainFloats: 16 }), /anchor/);
  }
  for (const name of ['characterBvhQuery', 'intersectTriangle']) {
    const body = definition(canonical, name);
    assert.throws(() => createPlanetMeshAggregateWGSL(canonical.replace(body, ''), { terrainFloats: 16 }), /canonical function/);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('real binding16/496-byte uniform wrapper with header word123 validates through Naga', { skip: !existsSync(validator) }, () => {
  const source = `
struct FrameUniforms { words: array<vec4f,31> }
@group(0) @binding(0) var<uniform> u: FrameUniforms;
@group(0) @binding(16) var<storage,read> terrainPatch: array<f32>;
@group(1) @binding(0) var<storage,read_write> results: array<vec4f>;
${createPlanetMeshAggregateWGSL(canonical, { terrainFloats: 16 })}
@compute @workgroup_size(1) fn main() {
  let nearest = planetMeshAggregateQuery(vec3f(0.0),vec3f(0.0,0.0,-1.0),100.0,i32(u.words[30].w),false);
  let first = planetMeshAggregateQuery(vec3f(0.0),vec3f(1.0,0.0,0.0),100.0,i32(u.words[30].w),true);
  results[0]=nearest.surface;
  results[1]=vec4f(f32(nearest.chunk),f32(first.chunk),first.surface.x,1.0);
}`;
  const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
