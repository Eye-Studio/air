import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { createTriangleBvhQueryWGSL } from '../shaders/webgpu/triangle-bvh-query.mjs';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-character.js', import.meta.url), 'utf8'), scope);
const canonical = scope.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();

// Balanced extraction is independent of the projector's newline-based anchors.
function definition(source, name) {
  const start = source.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, name);
  const open = source.indexOf('{', start);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0);
  return source.slice(start, end);
}

const changes = [
  ['stopOnHit: bool) -> f32', 'stopOnHit: bool) -> vec4f'],
  ['  var found = false;', '  var bestInfo = vec4f(-1.0, 0.0, 0.0, -1.0);'],
  ['if (stopOnHit) { return hit.x; }', 'if (stopOnHit) { return vec4f(hit.xyz, f32(tri)); }'],
  ['        found = true;', '        bestInfo = vec4f(hit.xyz, f32(tri));'],
  ['  return select(-1.0, best, found);', '  return bestInfo;'],
];

test('triangle predicate is byte-for-byte canonical except its function name', () => {
  for (const queryName of ['triangleMeshQuery', 'terrainQuery_2']) {
    const output = createTriangleBvhQueryWGSL(canonical, { queryName });
    const predicate = definition(output, queryName + 'Triangle')
      .replace(`fn ${queryName}Triangle(`, 'fn intersectTriangle(');
    assert.equal(predicate, definition(canonical, 'intersectTriangle'));
  }
});

test('traversal differs only in names and distance/barycentric/triangle result bookkeeping', () => {
  const output = createTriangleBvhQueryWGSL(canonical, { bufferName: 'terrainNodes', queryName: 'terrainQuery' });
  let restored = definition(output, 'terrainQuery')
    .replace(/\bterrainQueryTriangle\b/g, 'intersectTriangle')
    .replace(/\bterrainQuery\b/g, 'characterBvhQuery')
    .replace(/\bterrainNodes\b/g, 'characterTris');
  for (const [before, after] of changes) {
    assert.equal(restored.split(after).length, 2, `one projected anchor: ${after}`);
    restored = restored.replace(after, before);
  }
  assert.equal(restored, definition(canonical, 'characterBvhQuery'));
  assert.match(output, /vec4f\(-1\.0, 0\.0, 0\.0, -1\.0\)/);
  assert.equal(output.match(/vec4f\(hit\.xyz, f32\(tri\)\)/g)?.length, 2,
    'nearest and stop-on-first-hit both return canonical barycentrics and source triangle id');
});

test('projection contains only two pure geometry functions and no unrelated character closure', () => {
  const output = createTriangleBvhQueryWGSL(canonical);
  assert.deepEqual([...output.matchAll(/\bfn\s+(\w+)\(/g)].map(match => match[1]),
    ['triangleMeshQueryTriangle', 'triangleMeshQuery']);
  assert.equal(output, definition(output, 'triangleMeshQueryTriangle') + '\n\n'
    + definition(output, 'triangleMeshQuery') + '\n');
  assert.doesNotMatch(output, /\b(?:character\w*|intersectTriangle|texture\w*|sampler|uniform|Hit)\b|\bu\s*\./);
  const noComments = output.replace(/\/\/[^\n]*/g, '');
  const calls = [...noComments.matchAll(/\b([A-Za-z]\w*)\s*\(/g)].map(match => match[1]);
  const allowed = new Set(['triangleMeshQueryTriangle', 'triangleMeshQuery', 'vec3f', 'vec4f',
    'cross', 'dot', 'abs', 'select', 'min', 'max', 'any', 'i32', 'f32', 'if']);
  assert.deepEqual([...new Set(calls.filter(name => !allowed.has(name)))], []);
});

test('identifier shape and name collisions reject before emitting WGSL', () => {
  for (const invalid of ['', '_private', '1buffer', 'a-b', 'a.b', 'a b', 'x\n',
    'x; @compute', '\u00e9', null, 7, {}]) {
    for (const key of ['bufferName', 'queryName']) {
      assert.throws(() => createTriangleBvhQueryWGSL(canonical, { [key]: invalid }), /identifiers/);
    }
  }
  for (const bufferName of ['query', 'queryTriangle']) {
    assert.throws(() => createTriangleBvhQueryWGSL(canonical, { queryName: 'query', bufferName }), /identifiers/);
  }
  for (const value of [null, undefined, 0, {}]) {
    assert.throws(() => createTriangleBvhQueryWGSL(value), /Canonical triangle source/);
  }
});

test('missing or duplicate canonical functions and every changed traversal anchor fail closed', () => {
  for (const name of ['characterBvhQuery', 'intersectTriangle']) {
    const body = definition(canonical, name);
    assert.throws(() => createTriangleBvhQueryWGSL(canonical.replace(body, '')), /canonical function/);
    assert.throws(() => createTriangleBvhQueryWGSL(canonical + '\n' + body), /canonical function/);
  }
  for (const [before] of changes) {
    assert.equal(canonical.split(before).length, 2, 'mutation targets one canonical anchor');
    assert.throws(() => createTriangleBvhQueryWGSL(canonical.replace(before, '/* removed anchor */')),
      /projection anchor/);
    assert.throws(() => createTriangleBvhQueryWGSL(canonical.replace(before, before + '\n' + before)),
      /projection anchor/);
  }
});

const rootValidator = fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || rootValidator;
test('complete minimal storage query module validates through Naga, not GPU execution',
  { skip: !existsSync(validator) }, () => {
    for (const options of [{}, { bufferName: 'terrainNodes', queryName: 'terrainQuery' }]) {
      const bufferName = options.bufferName ?? 'triangleData';
      const queryName = options.queryName ?? 'triangleMeshQuery';
      const source = `
@group(0) @binding(0) var<storage, read> ${bufferName}: array<f32>;
@group(0) @binding(1) var<storage, read_write> results: array<vec4f>;
${createTriangleBvhQueryWGSL(canonical, options)}
@compute @workgroup_size(1)
fn main() {
  results[0] = ${queryName}(vec3f(0.0), vec3f(0.0, 0.0, -1.0), 100.0, 1, 8, false);
  results[1] = ${queryName}(vec3f(0.0), vec3f(1.0, 0.0, 0.0), 100.0, 1, 8, true);
}
`;
      const result = spawnSync(validator, [], {
        input: source, encoding: 'utf8', windowsHide: true, timeout: 30000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  });
