import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';

const h = await loadRayTransport('glass'), range = h.builder.functionRange;
const original = h.ray.createRayCharacterWGSL();
const scoped = withCharacterBvhVisibility(h), code = scoped.ray.createRayCharacterWGSL();

test('scoped aliases override only the character factory without mutating the ordinary bank', () => {
  assert.notEqual(scoped, h); assert.notEqual(scoped.ray, h.ray); assert.notEqual(scoped.window, h.window);
  assert.equal(scoped.window.EngineShaderChunks.webgpuRay, scoped.ray);
  assert.equal(h.window.EngineShaderChunks.webgpuRay, h.ray);
  assert.equal(h.ray.createRayCharacterWGSL(), original);
  for (const key of Object.keys(h.ray)) if (key !== 'createRayCharacterWGSL') assert.equal(scoped.ray[key], h.ray[key]);
  assert.equal(scoped.manifest, h.manifest); assert.equal(scoped.characterVisibility.primaryFallback, false);
  assert.equal(scoped.characterVisibility.ordinaryAccepted, false);
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false };
  const before = h.manifest.buildRayPassWGSL(h.ray, 'trace', params);
  const after = scoped.manifest.buildRayPassWGSL(scoped.ray, 'trace', params);
  assert.match(after, /fn qaCharacterNearest\(/); assert.notEqual(before, after);
  assert.equal(h.manifest.buildRayPassWGSL(h.ray, 'trace', params), before);
});

test('all original ray, shadow, slab, triangle and normal APIs remain byte-identical except traceCharacter', () => {
  for (const match of original.matchAll(/\bfn\s+(\w+)\s*\(/g)) if (match[1] !== 'traceCharacter')
    assert.equal(range(code, match[1]).text, range(original, match[1]).text, match[1]);
  assert.equal((code.match(/@group\(/g) ?? []).length, 0);
  assert.doesNotMatch(code, /var<private>|var<workgroup>|@compute/);
});

test('nearest traversal retains exact canonical slab, escape and nearest-hit expressions', () => {
  const query = range(code, 'qaCharacterNearest').text, old = range(original, 'characterBvhQuery').text;
  const slabStart = '    let parallel = abs(rd) < vec3f(1e-20);';
  const slabEnd = '    let tri = i32(characterTris[b + 7]);';
  assert.equal(query.slice(query.indexOf(slabStart), query.indexOf('    let triValue =')),
    old.slice(old.indexOf(slabStart), old.indexOf(slabEnd)));
  for (const expression of ['var node = 0;', 'var best = maxDist;', 'if (node >= nodes) { break; }',
    'let b = triBase - nodes * 8 + node * 8;', 'node = i32(characterTris[b + 3]);',
    'let hit = intersectTriangle(ro, rd, a, c, d);',
    'if (hit.x > 0.0 && (hit.x < best || (hit.x == best && (nearest.w < 0.0 || f32(tri) < nearest.w))))',
    'best = hit.x;', 'node = node + 1;']) assert.ok(query.includes(expression), expression);
  assert.doesNotMatch(query, /stopOnHit|return hit.x|characterTriCount|Capsule/);
  assert.match(query, /nearest = vec4f\(hit.xyz, f32\(tri\)\)/);
  assert.match(query, /return nearest;/);
});

test('material/UV/normal-map body is exactly extracted and addresses full-base UV slots', () => {
  const old = range(original, 'traceCharacter').text, trace = range(code, 'traceCharacter').text;
  const start = '      let w = 1.0 - triHit.y - triHit.z;';
  const material = old.slice(old.indexOf(start), -'    }\n  }\n  return hit;\n}'.length);
  let restored = trace.slice(trace.indexOf(start), -'\n  return hit;\n}'.length);
  for (const slot of [0, 1, 2]) restored = restored.replace(`qaCharacterTriUv(i, ${slot}, fullBase)`, `charTriUv(i, ${slot})`);
  assert.equal(restored, material);
  assert.match(range(code, 'qaCharacterTriUv').text, /fullBase \+ tri \* 16 \+ 9 \+ slot \* 2/);
  assert.match(range(code, 'qaCharacterTriPos').text, /fullBase \+ tri \* 16 \+ slot \* 3/);
  assert.doesNotMatch(trace, /characterTriCount|characterCapsule|useCharacterShadowFallback|for \(/);
  assert.match(trace, /let nodeValue = -u.labMaterialParams.z/);
  assert.match(trace, /let baseValue = u.labMaterialParams.w/);
});

test('metadata and packet bounds are checked before integer conversions or dependent loads', () => {
  const trace = range(code, 'traceCharacter').text, query = range(code, 'qaCharacterNearest').text;
  assert.ok(trace.indexOf('floor(nodeValue) != nodeValue') < trace.indexOf('i32(nodeValue)'));
  assert.ok(trace.indexOf('floor(baseValue) != baseValue') < trace.indexOf('i32(baseValue)'));
  assert.match(trace, /!\(nodeValue >= 1.0\)/); assert.match(trace, /!\(baseValue <= 2147483520.0\)/);
  assert.match(query, /triBase < nodes \* 8/); assert.match(query, /size - u32\(triBase\) < 16u/);
  assert.ok(query.indexOf('size > 2147483647u') < query.indexOf('let lo ='));
  assert.match(query, /!\(escapeValue > f32\(node\)\)/); assert.match(query, /escapeValue <= f32\(nodes\)/);
  assert.ok(query.indexOf('floor(triValue) != triValue') < query.indexOf('let tri = i32(triValue)'));
  assert.ok(query.indexOf('(size - u32(triBase) - 16u) / 16u') < query.indexOf('let t = triBase + tri * 16'));
});

test('any canonical source drift, missing factory or repeated specialization rejects', () => {
  for (const from of ['let parallel = abs(rd)', 'let roughness = clamp(', 'let b = tri * 16 + 9']) {
    const altered = { ...h, ray: { ...h.ray, createRayCharacterWGSL: () => original.replace(from, '/* drift */' + from) } };
    assert.throws(() => withCharacterBvhVisibility(altered), /Canonical character shader drift/);
  }
  assert.throws(() => withCharacterBvhVisibility({}), /factory required/);
  assert.throws(() => withCharacterBvhVisibility(scoped), /Canonical character shader drift/);
});
