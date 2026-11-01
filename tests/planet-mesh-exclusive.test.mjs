import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createPlanetMeshAggregateWGSL as aggregate } from '../shaders/webgpu/planet-mesh-aggregate.mjs';
import { createPlanetMeshBodyAdapterWGSL as adapt, registerPlanetMeshBodyAdapter }
  from '../shaders/webgpu/planet-mesh-body-adapter.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const loaded = await loadRayTransport('specular');
registerPlanetMeshBodyAdapter(loaded.window);
const { ray, manifest } = loaded;
const character = ray.createRayCharacterWGSL();
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, pruneStageFunctions: true,
  reliefSourceCapability: 'full', planetMeshAggregate: true, planetMeshExclusive: true };
const exclusive = ray.createRayIntersectionsWGSL(params);

function block(source, marker) {
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  assert.ok(start >= 0 && open > start, marker);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, marker);
  return source.slice(start, end);
}
const fn = (source, name) => block(source, 'fn ' + name + '(');

test('exclusive omission and explicit false preserve pre-exclusive factory and adapter bytes', () => {
  const before = read('shaders/webgpu/ray-intersections.js')
    .replace(',planetMeshExclusive=false}', '}')
    .replace("    if(typeof planetMeshExclusive!=='boolean'||planetMeshExclusive&&!planetMeshAggregate)throw TypeError('intersection exclusive mesh capability');\n", '')
    .replace(',{exclusive:planetMeshExclusive});', ');');
  assert.ok(!before.includes('planetMeshExclusive'));
  const scope = { window: { EngineShaderChunks: {}, EnginePlanetMeshBodyAdapter: loaded.window.EnginePlanetMeshBodyAdapter } };
  vm.createContext(scope);
  for (const path of ['shaders/webgpu/ray-character.js', 'shaders/webgpu/global-relief.js']) vm.runInContext(read(path), scope);
  vm.runInContext(before, scope);
  const previous = scope.window.EngineShaderChunks.webgpuRay;
  for (const options of [{}, { globalRelief: true }, { planetMeshAggregate: true },
    { globalRelief: true, planetMeshAggregate: true }, { worldGeometry: false }]) {
    const expected = previous.createRayIntersectionsWGSL(options);
    assert.equal(ray.createRayIntersectionsWGSL(options), expected);
    assert.equal(ray.createRayIntersectionsWGSL({ ...options, planetMeshExclusive: false }), expected);
  }
  const base = ray.createRayIntersectionsWGSL({ globalRelief: true });
  assert.equal(adapt(base, character), adapt(base, character, { exclusive: false }));
  assert.equal(aggregate(character, { terrainFloats: 16 }), aggregate(character, { terrainFloats: 16, maskBody: false }));
});

const masked = aggregate(character, { terrainFloats: 16, maskBody: true });
const leaf = fn(masked, 'planetMeshLeafQuery');
const acceptance = block(leaf, 'if (hit.x > 0.0 && hit.x < best');

// Translate only the actual acceptance block, not traversal or triangle math.
// This tests ordering/control flow; JS arithmetic is not a GPU f32 emulator.
function leafDecisions(hits, { shift = 0, stopOnHit = false, maxDist = 100,
  origin = [7, 8, 9], mask = () => false } = {}) {
  let best = maxDist, bestInfo = [-1, 0, 0, -1];
  const calls = [];
  const run = new Function('hit', 'tri', 'best', 'bestInfo', 'maskShift', 'maskOrigin', 'rd',
    'stopOnHit', 'gravityBodySphereRootMasked', 'vec4f', 'f32',
    acceptance + '\nreturn {best,bestInfo};');
  for (const [tri, distance] of hits.entries()) {
    const hit = { x: distance, xyz: [distance, .2, .3] };
    const result = run(hit, tri, best, bestInfo, shift, origin, [0, 0, -1], stopOnHit,
      (ro, rd, t) => { calls.push({ ro, rd, t }); return mask(t, tri); }, (...v) => v.flat(), Number);
    if (Array.isArray(result)) return { hit: result, calls, early: true };
    ({ best, bestInfo } = result);
  }
  return { hit: bestInfo, calls, early: false };
}

test('10mm and footprint filter precede any-hit return and best update inside every leaf', () => {
  assert.match(acceptance, /hit\.x \+ maskShift > 0\.01\s*&& !gravityBodySphereRootMasked\(maskOrigin, rd, hit\.x \+ maskShift\)/);
  assert.ok(acceptance.indexOf('gravityBodySphereRootMasked') < acceptance.indexOf('if (stopOnHit)'));
  assert.ok(acceptance.indexOf('gravityBodySphereRootMasked') < acceptance.indexOf('best = hit.x'));
  assert.equal((leaf.match(/best = hit\.x;/g) ?? []).length, 1);
  for (const stopOnHit of [false, true]) {
    const later = leafDecisions([.005, .01, 2, 4], { stopOnHit, mask: t => t === 2 });
    assert.deepEqual(later.hit, [4, .2, .3, 3]);
    assert.deepEqual(later.calls.map(c => c.t), [2, 4]);
    assert.equal(later.early, stopOnHit);
    assert.equal(leafDecisions([2, 4], { stopOnHit, mask: () => true }).hit[0], -1);
  }
  assert.equal(leafDecisions([4, 2, 3]).hit[0], 2);
  assert.equal(leafDecisions([4, 2, 3], { stopOnHit: true }).hit[0], 4);
  assert.equal(leafDecisions([4], { maxDist: 4 }).hit[0], -1);
});

test('mask distance is original-ray t plus TLAS shift, never BLAS-local t', () => {
  const result = leafDecisions([.005, .02], { shift: 100, mask: t => t < 100.01 });
  assert.equal(result.hit[0], .02);
  assert.deepEqual(result.calls.map(c => c.t), [100.005, 100.02]);
  assert.deepEqual(result.calls[0].ro, [7, 8, 9]);
  const top = fn(masked, 'planetMeshTopQuery');
  assert.match(top, /let localOrigin = fma\(rd, vec3f\(shift\), ro - offset\);/);
  assert.match(top, /localHit\.x \+ shift/);
  const call = top.match(/let localHit = planetMeshLeafQuery\([\s\S]*?;/)?.[0];
  assert.ok(call);
  assert.match(call, /geometryBase, maskOrigin, shift, stopOnHit\);/);
  assert.doesNotMatch(call, /geometryBase, localOrigin,/);
});

test('masked leaf preserves canonical slab and triangle predicates except explicit admission', () => {
  const unmasked = aggregate(character, { terrainFloats: 16 });
  const restored = leaf.replace(', maskOrigin: vec3f, maskShift: f32', '')
    .replace(' && hit.x + maskShift > 0.01\n          && !gravityBodySphereRootMasked(maskOrigin, rd, hit.x + maskShift)', '');
  assert.equal(restored, fn(unmasked, 'planetMeshLeafQuery'));
  assert.equal(fn(masked, 'planetMeshLeafQueryTriangle'), fn(unmasked, 'planetMeshLeafQueryTriangle'));
});

test('mask origin must preserve original world f32 rather than subtract/add camera reconstruction', () => {
  const original = Math.fround(.25), camera = Math.fround(2 ** 24);
  const relative = Math.fround(original - camera);
  const reconstructed = Math.fround(relative + camera);
  assert.equal(original, .25); assert.equal(reconstructed, 0);
  const covers = x => x >= .125 && x <= .375;
  assert.equal(covers(original), true); assert.equal(covers(reconstructed), false);
  assert.doesNotMatch(fn(masked, 'planetMeshTopQuery'), /geometryBase, ro \+ uCamPos\(\), shift,/,
    'Reconstructed origin loses an original f32 quarter metre and changes a footprint mask; thread original world origin explicitly.');
  const query = fn(masked, 'planetMeshAggregateQuery'), top = fn(masked, 'planetMeshTopQuery');
  assert.match(query, /header: i32, maskOrigin: vec3f, stopOnHit: bool/);
  assert.match(query, /planetMeshTopQuery\(ro,rd,maxDist,nodes,nodes\*8,header,maskOrigin,stopOnHit\)/);
  assert.match(top, /header: i32, maskOrigin: vec3f, stopOnHit: bool/);
  for (const name of ['intersectGravityBodyHit', 'intersectGravityBodyDistanceHit']) {
    const body = fn(exclusive, name);
    assert.match(body, /planetMeshTopQuery\(ro-uCamPos\(\), rd, 1\.0e12, i32\(terrainPatch\[header\+3\]\), i32\(terrainPatch\[header\+3\]\)\*8, header, ro, false\)/);
    assert.doesNotMatch(body, /planetMeshAggregateQuery/);
    const guard = 'if (!planetMeshBodyHeaderValid(header)) { return out; }';
    assert.equal(body.split(guard).length, 2);
    assert.ok(body.indexOf(guard) < body.indexOf('let mesh = planetMeshTopQuery('));
    assert.ok(body.indexOf(guard) < body.indexOf('terrainPatch[header+3]'));
    assert.ok(body.indexOf('let mesh = planetMeshTopQuery(') < body.indexOf('let terrainMinT ='));
  }
});

function executeBody({ distanceOnly = false, radius = 6371000, valid = true, distance = 4,
  local = -1, minT = .001 } = {}) {
  const name = distanceOnly ? 'intersectGravityBodyDistanceHit' : 'intersectGravityBodyHit';
  const source = fn(exclusive, name);
  const body = source.slice(source.indexOf('{')).replace('var out: GravityBodyHit;', 'let out = {};')
    .replace(/\bvar\s+/g, 'let ').replace('ro-uCamPos()', 'subtract(ro,uCamPos())');
  const calls = [];
  const terrainPatch = new Proxy({}, { get(_, index) {
    assert.ok(calls.includes('header') && valid, 'header storage read before successful validation');
    assert.equal(index, '67'); return 5;
  } });
  const scope = { u: { prevCamUp: { w: 64 } }, i32: Math.trunc,
    terrainPatch,
    vec3f: (...v) => v.length === 1 ? [v[0], v[0], v[0]] : v,
    uGravityBodyRadius: () => radius, uCamPos: () => [1, 2, 3],
    subtract: (a, b) => a.map((v, i) => v - b[i]),
    planetMeshBodyHeaderValid() { calls.push('header'); return valid; },
    planetMeshTopQuery(relative, rd, maxDist, nodes, triBase, header, maskOrigin, stopOnHit) {
      assert.deepEqual(calls, ['header']);
      assert.deepEqual(Array.from(relative), [10, 20, 30]);
      assert.deepEqual(Array.from(maskOrigin), [11, 22, 33]);
      assert.deepEqual(Array.from(rd), [0, 0, -1]);
      assert.equal(maxDist, 1e12); assert.equal(header, 64); assert.equal(stopOnHit, false);
      assert.equal(nodes, 5); assert.equal(triBase, 40);
      calls.push('query'); return { surface: { x: distance }, chunk: 0 };
    },
    planetMeshBodyNormal() { calls.push('normal'); return [0, 0, 1]; },
    terrainExplicitRayMinT: () => minT,
    intersectTerrainPatch() { calls.push('local'); return { x: local, yzw: [0, 1, 0] }; },
  };
  vm.runInNewContext(`this.result=(function(ro,rd) ${body})([11,22,33],[0,0,-1]);`, scope);
  return { result: JSON.parse(JSON.stringify(scope.result)), calls };
}

test('exclusive header/radius misses fail closed; exact local nearest tail and normals remain', () => {
  for (const distanceOnly of [false, true]) {
    const name = distanceOnly ? 'intersectGravityBodyDistanceHit' : 'intersectGravityBodyHit';
    const before = fn(ray.createRayIntersectionsWGSL({ globalRelief: true }), name);
    const after = fn(exclusive, name);
    const marker = '  let terrainMinT = terrainExplicitRayMinT(ro);';
    const expectedTail = before.slice(before.indexOf(marker))
      .replace('var isTerrain = select(0.0, 1.0, usesGlobalRelief);', 'var isTerrain = 1.0;')
      .replace('var n = globalNormal;', 'var n = meshNormal;');
    assert.equal(after.slice(after.indexOf(marker)), expectedTail);
    assert.deepEqual(executeBody({ distanceOnly, radius: .25 }).calls, []);
    const invalid = executeBody({ distanceOnly, valid: false, local: 2 });
    assert.equal(invalid.result.t, -1); assert.deepEqual(invalid.calls, ['header']);
    const localWin = executeBody({ distanceOnly, local: 2 });
    assert.deepEqual(localWin.result, { t: 2, isTerrain: 1, normal: [0, 1, 0] });
    const tie = executeBody({ distanceOnly, local: 4 });
    assert.equal(tie.result.t, 4);
    assert.deepEqual(tie.result.normal, distanceOnly ? [0, 0, 0] : [0, 0, 1]);
    assert.equal(executeBody({ distanceOnly, local: .001 }).result.t, 4);
    assert.equal(executeBody({ distanceOnly, distance: -1, local: 2 }).result.t, 2);
    assert.equal(executeBody({ distanceOnly, distance: -1 }).result.t, -1);
    if (distanceOnly) assert.ok(!localWin.calls.includes('normal'));
  }
  const normal = fn(exclusive, 'planetMeshBodyNormal');
  assert.match(normal, /geometryBase \+ i32\(terrainPatch\[descriptor\+4\]\) \+ i32\(hit.surface.w\)\*16/);
  assert.match(normal, /normalize\(cross\(b-a,c-a\)\)/);
  assert.doesNotMatch(exclusive, /planetMeshCanonicalBody/);
});

test('direct TLAS admission retains the entire aggregate header contract exactly once', () => {
  const capacity = exclusive.match(/const TERRAIN_STORAGE_FLOATS: u32 = (\d+)u;/);
  assert.ok(capacity);
  const query = fn(aggregate(character, { terrainFloats: Number(capacity[1]), maskBody: true }), 'planetMeshAggregateQuery');
  const end = query.indexOf('  return planetMeshTopQuery(');
  assert.ok(end > 0);
  const expected = query.slice(0, end)
    .replace(/^fn planetMeshAggregateQuery\([^\n]+\{/, 'fn planetMeshBodyHeaderValid(header: i32) -> bool {')
    .replace('  let miss = PlanetMeshSceneHit(vec4f(-1.0,0.0,0.0,-1.0),-1);\n', '')
    .replaceAll('return miss;', 'return false;') + '  return true;\n}';
  const actual = fn(exclusive, 'planetMeshBodyHeaderValid');
  assert.equal(actual, expected);
  for (const guard of ['header > size-16', 'header%64 != 0', 'terrainPatch[header] != 638217.0',
    'terrainPatch[header+1] != 1.0', 'planetAggregateInteger(terrainPatch[header+2],1,16777215)',
    'planetAggregateInteger(terrainPatch[header+3],1,8191)',
    'planetAggregateInteger(terrainPatch[header+4],1,4096)',
    'planetAggregateInteger(terrainPatch[header+9],0,2)',
    'terrainPatch[header+11] != f32(size)', 'terrainPatch[header+15]',
    'nodes != chunks*2-1', 'nodeBase != header+16', 'descriptorBase != nodeBase+nodes*8',
    'header != firstView+viewSlot*stride', 'geometryBase < header+stride',
    'geometryBase > firstView+3*stride', '(geometryBase-firstView)%stride != 0',
    'geometryBase+geometryWords != size']) assert.ok(actual.includes(guard), guard);
});

test('exclusive capability rejects unsupported cohorts and mutated canonical anchors', () => {
  for (const value of [1, null, 'true']) {
    assert.throws(() => aggregate(character, { terrainFloats: 16, maskBody: value }), /capability/);
    assert.throws(() => adapt(ray.createRayIntersectionsWGSL(), character, { exclusive: value }), /capability/);
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, planetMeshExclusive: value }), /capability/);
  }
  for (const patch of [{ planetMeshAggregate: false }, { worldGeometry: false },
    { reliefSourceCapability: 'single-point-v3' }, { reliefSourceCapability: 'parent-fine-v1' },
    { reliefDirectionalBounds: true }, { solarParentDirectionalBounds: true }]) {
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, ...patch }));
  }
  assert.throws(() => aggregate(character.replace('if (hit.x > 0.0 && hit.x < best)',
    'if (hit.x > 0.0 && hit.x <= best)'), { terrainFloats: 16, maskBody: true }), /anchor/);
  assert.throws(() => adapt(ray.createRayIntersectionsWGSL().replace(
    '  let terrainMinT = terrainExplicitRayMinT(ro);', ''), character, { exclusive: true }), /anchors/);
});

const specular = manifest.buildSpecularTransportWGSL(ray, params);
const direct = manifest.buildDirectTransportWGSL(ray, params);
const modules = [...Object.entries(specular.files), ...Object.entries(direct.files),
  ['trace.wgsl', manifest.buildRayPassWGSL(ray, 'trace', params)]];

test('all five production Specular files, Direct graph and full trace contain no canonical fallback', () => {
  assert.equal(Object.keys(specular.files).length, 5);
  for (const [name, source] of modules) {
    assert.doesNotMatch(source, /\bplanetMeshCanonicalBody\w*\s*\(/, name);
    assert.doesNotMatch(source, /\bintersectGlobalRelief\s*\(/, name);
    assert.doesNotMatch(source, /\bplanetMeshAggregateQuery\s*\(/, name);
    if (source.includes('fn planetMeshBodyHeaderValid(')) {
      assert.equal(fn(source, 'planetMeshBodyHeaderValid'), fn(exclusive, 'planetMeshBodyHeaderValid'), name);
    }
    if (source.includes('fn intersectGravityBodyHit(')) {
      assert.match(fn(source, 'intersectGravityBodyHit'), /if \(!planetMeshBodyHeaderValid\(header\)\) \{ return out; \}/, name);
    }
  }
  assert.match(specular.files['specular-solar-lighting.wgsl'], /fn planetMeshLeafQuery\(/);
  assert.match(specular.files['specular-solar-lighting.wgsl'], /fn planetMeshBodyHeaderValid\(/);
  assert.match(specular.files['specular-solar-lighting.wgsl'], /gravityBodySphereRootMasked\(maskOrigin, rd, hit.x \+ maskShift\)/);
  for (const build of ['buildSpecularTransportWGSL', 'buildDirectTransportWGSL']) {
    const ordinary = { ...params, planetMeshAggregate: false };
    delete ordinary.planetMeshExclusive;
    assert.deepEqual(manifest[build](ray, ordinary).files,
      manifest[build](ray, { ...ordinary, planetMeshExclusive: false }).files);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
for (const [name, source] of modules) {
  test('Naga validates complete exclusive production ' + name, { skip: !existsSync(validator) }, () => {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
}
