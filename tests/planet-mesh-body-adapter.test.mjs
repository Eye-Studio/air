import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { createPlanetMeshBodyAdapterWGSL as adapt, registerPlanetMeshBodyAdapter as register }
  from '../shaders/webgpu/planet-mesh-body-adapter.mjs';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';
import { registerOverviewReliefSource } from '../shaders/webgpu/overview-relief-registration.mjs';
import { registerSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-registration.mjs';
import { registerPointPairReliefSource } from '../shaders/webgpu/point-pair-relief-registration.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
function definition(source, name) {
  const begin = source.indexOf(`fn ${name}(`), open = source.indexOf('{', begin);
  assert.ok(begin >= 0 && open > begin, name);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0); return source.slice(begin, end);
}
function context({ registered = true, intersections = read('shaders/webgpu/ray-intersections.js') } = {}) {
  const scope = { window: { EngineShaderChunks: {} } }; vm.createContext(scope);
  if (registered) register(scope.window);
  for (const path of ['shaders/webgpu/ray-character.js', 'shaders/webgpu/global-relief.js']) {
    vm.runInContext(read(path), scope);
  }
  vm.runInContext(intersections, scope);
  return { scope, ray: scope.window.EngineShaderChunks.webgpuRay };
}

test('omitted/false opt-in is byte-identical to the pre-option intersection factory', () => {
  const source = read('shaders/webgpu/ray-intersections.js').replaceAll('\r\n', '\n');
  const adapterBlock = `    if(planetMeshAggregate){
      const build=window.EnginePlanetMeshBodyAdapter?.createPlanetMeshBodyAdapterWGSL;
      if(typeof build!=='function')throw Error('Shared planet mesh body adapter missing');
      source=build(source,window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL(),{exclusive:planetMeshExclusive});
    }
`;
  let legacy = source;
  for (const [before, after] of [
    ['{worldGeometry=true,globalRelief=false,planetMeshAggregate=false,planetMeshExclusive=false}', '{worldGeometry=true,globalRelief=false}'],
    ["    if(typeof planetMeshAggregate!=='boolean'||planetMeshAggregate&&!worldGeometry)throw TypeError('intersection planetMeshAggregate capability');\n", ''],
    ["    if(typeof planetMeshExclusive!=='boolean'||planetMeshExclusive&&!planetMeshAggregate)throw TypeError('intersection exclusive mesh capability');\n", ''],
    [adapterBlock, ''],
  ]) {
    assert.equal(legacy.split(before).length, 2); legacy = legacy.replace(before, after);
  }
  const current = context().ray, old = context({ intersections: legacy }).ray;
  for (const options of [{}, { globalRelief: true }, { worldGeometry: false }]) {
    assert.equal(current.createRayIntersectionsWGSL(options), old.createRayIntersectionsWGSL(options));
    assert.equal(current.createRayIntersectionsWGSL({ ...options, planetMeshAggregate: false }), old.createRayIntersectionsWGSL(options));
  }
});

test('canonical fallbacks are unchanged and wrapper tail preserves local nearest selection exactly', () => {
  const { ray } = context();
  for (const globalRelief of [false, true]) {
    const before = ray.createRayIntersectionsWGSL({ globalRelief });
    const after = ray.createRayIntersectionsWGSL({ globalRelief, planetMeshAggregate: true });
    for (const name of ['intersectGravityBodyHit', ...(globalRelief ? ['intersectGravityBodyDistanceHit'] : [])]) {
      const alias = name === 'intersectGravityBodyHit' ? 'planetMeshCanonicalBodyHit' : 'planetMeshCanonicalBodyDistanceHit';
      const original = definition(before, name), wrapper = definition(after, name);
      assert.equal(definition(after, alias).replace(`fn ${alias}(`, `fn ${name}(`), original);
      const marker = '  let terrainMinT = terrainExplicitRayMinT(ro);';
      const expectedTail = original.slice(original.indexOf(marker))
        .replace(globalRelief ? 'var isTerrain = select(0.0, 1.0, usesGlobalRelief);' : 'var isTerrain = 0.0;', 'var isTerrain = 1.0;')
        .replace(globalRelief ? 'var n = globalNormal;' : 'var n = vec3f(0.0);', 'var n = meshNormal;');
      assert.equal(wrapper.slice(wrapper.indexOf(marker)), expectedTail);
      assert.match(wrapper, /planetMeshAggregateQuery\(ro-uCamPos\(\), rd, 1\.0e12, header, false\)/);
    }
    assert.equal(definition(after, 'gravityBodySphereRootMasked'), definition(before, 'gravityBodySphereRootMasked'));
    assert.equal(definition(after, 'intersectTerrainPatch'), definition(before, 'intersectTerrainPatch'));
  }
});

// Executes actual wrapper control flow with stubbed external geometry. This is
// not a WGSL interpreter, float32 emulator or GPU geometry/normal validation.
function execute({ distanceOnly = false, radius = 6371000, valid = true, distance = 4,
  masked = false, local = -1, minT = .001 } = {}) {
  const { ray } = context();
  const source = ray.createRayIntersectionsWGSL({ globalRelief: true, planetMeshAggregate: true });
  const name = distanceOnly ? 'intersectGravityBodyDistanceHit' : 'intersectGravityBodyHit';
  const fn = definition(source, name); let body = fn.slice(fn.indexOf('{'));
  assert.ok(body.includes('var out: GravityBodyHit;') && body.includes('ro-uCamPos()'));
  body = body.replace('var out: GravityBodyHit;', 'let out = {};')
    .replace(/\bvar\s+/g, 'let ').replace('ro-uCamPos()', 'subtract(ro,uCamPos())');
  const calls = [], fallback = { t: 77, isTerrain: 0, normal: [0, 1, 0] };
  const s = { u: { prevCamUp: { w: 64 } }, i32: Math.trunc,
    vec3f: (...v) => v.length === 1 ? [v[0], v[0], v[0]] : v,
    uGravityBodyRadius: () => radius, uCamPos: () => [1, 2, 3],
    subtract: (a, b) => a.map((v, i) => v - b[i]),
    planetMeshBodyHeaderValid(header) { calls.push(['header', header]); return valid; },
    planetMeshAggregateQuery(...args) { calls.push(['query', ...args]); return { surface: { x: distance }, chunk: 0 }; },
    gravityBodySphereRootMasked(...args) { calls.push(['mask', ...args]); return masked; },
    planetMeshBodyNormal(...args) { calls.push(['normal', ...args]); return [0, 0, 1]; },
    terrainExplicitRayMinT: () => minT,
    intersectTerrainPatch(...args) { calls.push(['terrain', ...args]); return { x: local, yzw: [0, 1, 0] }; },
    planetMeshCanonicalBodyHit() { calls.push(['fallback']); return fallback; },
    planetMeshCanonicalBodyDistanceHit() { calls.push(['fallback']); return fallback; },
  };
  vm.runInNewContext(`this.result=(function(ro,rd) ${body})([11,22,33],[0,0,-1]);`, s);
  return { result: JSON.parse(JSON.stringify(s.result)), calls, fallback };
}

test('actual wrapper control flow preserves radius, header, 10mm and mask fallback gates', () => {
  const disabled = execute({ radius: .25 }); assert.equal(disabled.result.t, -1); assert.deepEqual(disabled.calls, []);
  const invalid = execute({ valid: false }); assert.deepEqual(invalid.result, invalid.fallback);
  assert.deepEqual(invalid.calls.map(c => c[0]), ['header', 'fallback']);
  for (const distance of [.001, .005, .01]) {
    const r = execute({ distance }); assert.deepEqual(r.result, r.fallback);
    assert.ok(!r.calls.some(c => c[0] === 'terrain' || c[0] === 'normal'));
  }
  const mask = execute({ masked: true }); assert.deepEqual(mask.result, mask.fallback);
  const admitted = execute({ distance: .010001 }); assert.equal(admitted.result.t, .010001);
  assert.deepEqual(Array.from(admitted.calls.find(c => c[0] === 'query')[1]), [10, 20, 30]);
  assert.deepEqual(admitted.result.normal, [0, 0, 1]);
});

test('local nearest tail owns material-normal marker, retains ties/minimum and distance path skips normal work', () => {
  for (const distanceOnly of [false, true]) {
    const win = execute({ distanceOnly, distance: 4, local: 2 });
    assert.deepEqual(win.result, { t: 2, isTerrain: 1, normal: [0, 1, 0] });
    assert.equal(execute({ distanceOnly, distance: 4, local: 6 }).result.t, 4);
    assert.equal(execute({ distanceOnly, distance: 4, local: .001, minT: .001 }).result.t, 4);
    assert.equal(execute({ distanceOnly, distance: -1, local: 2 }).result.t, 2);
    const tie = execute({ distanceOnly, distance: 4, local: 4 });
    assert.deepEqual(tie.result.normal, distanceOnly ? [0, 0, 0] : [0, 0, 1]);
    if (distanceOnly) assert.ok(!win.calls.some(c => c[0] === 'normal'));
    const miss = execute({ distanceOnly, distance: -1 });
    assert.equal(miss.result.t, -1); assert.ok(!miss.calls.some(c => c[0] === 'fallback'));
  }
});

test('normal reconstruction indexes the winning packed triangle and keeps authored winding', () => {
  const { ray } = context(), normal = definition(ray.createRayIntersectionsWGSL({ planetMeshAggregate: true }), 'planetMeshBodyNormal');
  for (const fragment of ['descriptorBase + hit.chunk*8',
    'geometryBase + i32(terrainPatch[descriptor+4]) + i32(hit.surface.w)*16',
    'terrainPatch[tri+3],terrainPatch[tri+4],terrainPatch[tri+5]',
    'terrainPatch[tri+6],terrainPatch[tri+7],terrainPatch[tri+8]', 'normalize(cross(b-a,c-a))']) {
    assert.ok(normal.includes(fragment), fragment);
  }
});

test('registration and malformed source/capabilities reject without silent fallback', () => {
  const target = {}; assert.equal(register(target), register(target));
  assert.ok(Object.isFrozen(target.EnginePlanetMeshBodyAdapter));
  assert.throws(() => register({ EnginePlanetMeshBodyAdapter: {} }), /Conflicting/);
  for (const value of [null, undefined, 1, 'x']) assert.throws(() => register(value), /target/);
  const { ray } = context();
  for (const planetMeshAggregate of [1, null, 'true']) assert.throws(() => ray.createRayIntersectionsWGSL({ planetMeshAggregate }), /capability/);
  assert.throws(() => ray.createRayIntersectionsWGSL({ worldGeometry: false, planetMeshAggregate: true }), /capability/);
  assert.throws(() => context({ registered: false }).ray.createRayIntersectionsWGSL({ planetMeshAggregate: true }), /adapter missing/);
  const source = ray.createRayIntersectionsWGSL(), character = ray.createRayCharacterWGSL();
  assert.throws(() => adapt(null, character), /source/);
  assert.throws(() => adapt(source.replace(/const TERRAIN_STORAGE_FLOATS: u32 = \d+u;/, ''), character), /capacity/);
  assert.throws(() => adapt(source.replace('  let terrainMinT = terrainExplicitRayMinT(ro);', ''), character), /body anchors/);
  assert.throws(() => adapt(source.replace('var n = vec3f(0.0);', 'var n = vec3f(1.0);'), character), /anchor/);
  const body = definition(source, 'intersectGravityBodyHit');
  assert.throws(() => adapt(source + '\n' + body, character), /definition/);
});

function production() {
  const { scope, ray } = context();
  for (const registration of [registerWaterSecondaryGeometry, registerOverviewReliefSource,
    registerSinglePointReliefSource, registerPointPairReliefSource]) registration(scope.window);
  const loader = read('native/tools/validate-pro-passes.mjs');
  const literal = loader.match(/const rayFiles = (\[[\s\S]*?\]);/)[1];
  const files = vm.runInNewContext(literal);
  for (const path of files) vm.runInContext(read(path), scope, { filename: path });
  return { ray, manifest: scope.window.EngineRayPassManifest };
}

test('manifest rejects incompatible source cohorts and forwards the explicit body opt-in to production trace', () => {
  const { ray, manifest } = production();
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, planetMeshAggregate: true };
  for (const patch of [{ worldGeometry: false }, { reliefDirectionalBounds: true }, { solarParentDirectionalBounds: true },
    { reliefSourceCapability: 'single-point-v3' }, { reliefSourceCapability: 'parent-fine-v1' }, { planetMeshAggregate: 1 }]) {
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'trace', { ...params, ...patch }));
  }
  const source = manifest.buildRayPassWGSL(ray, 'trace', params);
  assert.match(source, /fn planetMeshBodyHeaderValid/);
  assert.match(source, /fn planetMeshCanonicalBodyHit/);
  assert.match(source, /hit\.normal = select\(bodyN, bodyHit\.normal, bodyHit\.isTerrain > 0\.5\)/);
  assert.match(source, /hit\.roughness = 0\.82/);
  assert.match(source, /SceneTraceResult\(hit, tBody\)/);
  assert.equal(manifest.buildRayPassWGSL(ray, 'trace', { ...params, planetMeshAggregate: false }),
    manifest.buildRayPassWGSL(ray, 'trace', { ...params, planetMeshAggregate: undefined }));
});

const validator = process.env.AIR_WGSL_VALIDATOR
  || fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
test('actual shared native-compatible production trace with aggregate body hook validates through Naga', { skip: !existsSync(validator) }, () => {
  const { ray, manifest } = production();
  const source = manifest.buildRayPassWGSL(ray, 'trace', { maxSpheres: 32, worldGeometry: true,
    globalRelief: true, primaryWater: false, cloudTransport: false, planetMeshAggregate: true });
  const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});

function objectAt(source, marker) {
  const start = source.indexOf(marker), open = source.indexOf('{', start);
  assert.ok(start >= 0 && open > start);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0); return source.slice(open, end);
}

test('actual pipeline option prelude disables old transforms and rejects incompatible aggregate modes before resources', async () => {
  const source = read('rhi/webgpu-pro-pipelines.js');
  const start = source.indexOf('  async function createWebGPUProRenderPipelines(device, options) {');
  const end = source.indexOf('    const glassStages = ', start);
  assert.ok(start >= 0 && end > start);
  const prefix = source.slice(start, end);
  const scope = {};
  vm.runInNewContext(prefix + '\nreturn {planetMeshAggregate,reliefDirectionalBounds,solarParentDirectionalBounds,worldGeometry,reliefSourceCapability};\n}\nthis.options=createWebGPUProRenderPipelines;', scope);
  const dry = { worldGeometry: true, globalRelief: true, primaryWater: false };
  const old = await scope.options(null, dry);
  assert.equal(old.planetMeshAggregate, false);
  assert.equal(old.reliefDirectionalBounds, true); assert.equal(old.solarParentDirectionalBounds, true);
  const aggregate = await scope.options(null, { ...dry, planetMeshAggregate: true });
  assert.equal(aggregate.planetMeshAggregate, true);
  assert.equal(aggregate.reliefDirectionalBounds, false); assert.equal(aggregate.solarParentDirectionalBounds, false);
  for (const patch of [{ worldGeometry: false }, { reliefSourceCapability: 'single-point-v3' },
    { reliefDirectionalBounds: true }, { solarParentDirectionalBounds: true }, { planetMeshAggregate: 1 }]) {
    await assert.rejects(scope.options(null, { ...dry, planetMeshAggregate: true, ...patch }), /Planet aggregate/);
  }
});

test('extracted actual transport, aerial and atomic builder arguments propagate aggregate source capability', () => {
  const source = read('rhi/webgpu-pro-pipelines.js');
  const scope = { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: true,
    primaryPlanetSeed: false,
    glassSkyStage: false, globalRelief: true, planetMeshAggregate: true, planetMeshExclusive: false, cooperativeAtmosphere: false,
    proPrimarySkyMiss: true, reliefDirectionalBounds: false, solarParentDirectionalBounds: false,
    bank: { cloudTransport: false, reliefSourceCapability: 'full' }, passId: 'trace' };
  for (const marker of [
    "const graph = transports[id].build(ray, {",
    "const source = buildRayPassWGSL(ray, 'atmosphere', {",
    ': buildRayPassWGSL(ray, effectivePass, {',
  ]) {
    const expression = objectAt(source, marker);
    const options = vm.runInNewContext('(' + expression + ')', scope);
    assert.equal(options.planetMeshAggregate, true, marker);
    assert.equal(options.planetMeshExclusive, false, marker);
    assert.equal(options.worldGeometry, true);
    assert.equal(options.globalRelief, true);
    if ('reliefDirectionalBounds' in options) assert.equal(options.reliefDirectionalBounds, false);
    if ('solarParentDirectionalBounds' in options) assert.equal(options.solarParentDirectionalBounds, false);
  }
  const rhi = read('rhi/webgpu.js');
  const supplied = objectAt(rhi, 'createWebGPUProRenderPipelines(device, {');
  assert.match(supplied, /\bplanetMeshAggregate\s*,/);
  assert.match(supplied, /solarParentDirectionalBounds: !planetMeshAggregate &&/);
  const guard = rhi.match(/if \(typeof planetMeshAggregate[^;]+throw TypeError\('Planet mesh aggregate capability'\);/s)?.[0];
  assert.ok(guard);
  for (const patch of [{ worldGeometry: false }, { reliefSourceCapability: 'single-point-v3' },
    { reliefSourcePolicy: 'adaptive' }, { adaptiveAerialField: true }]) {
    assert.throws(() => vm.runInNewContext(guard, { planetMeshAggregate: true, worldGeometry: true,
      reliefSourceCapability: 'full', reliefSourcePolicy: 'legacy', adaptiveAerialField: false, ...patch }), /capability/);
  }
});

function extractedFunction(source, name) {
  const marker = 'function ' + name + '(', start = source.indexOf(marker);
  assert.ok(start >= 0);
  return source.slice(start, source.indexOf('{', start)) + objectAt(source, marker);
}

test('extracted Solar eligibility rejects aggregate mode for every comparison variant', () => {
  const scope = { planetMeshAggregate: true, solarOutwardPacketQualified: true };
  vm.runInNewContext(extractedFunction(read('rhi/webgpu-pro-pipelines.js'), 'solarComparisonSourceEligible')
    + '\nthis.eligible=solarComparisonSourceEligible;', scope);
  const bank = { cloudTransport: false, reliefSourceCapability: 'full' };
  for (const variant of ['scoped-sky', 'parent-grazing', 'outward-components']) {
    assert.equal(scope.eligible(bank, variant), false);
  }
  const unreadable = new Proxy({}, { get() { throw Error('aggregate gate must short-circuit'); } });
  assert.equal(scope.eligible(unreadable, 'scoped-sky'), false);
  scope.planetMeshAggregate = false;
  for (const variant of ['scoped-sky', 'parent-grazing', 'outward-components']) {
    assert.equal(scope.eligible(bank, variant), true);
  }
  assert.equal(scope.eligible({ ...bank, cloudTransport: true }, 'scoped-sky'), false);
  scope.solarOutwardPacketQualified = false;
  assert.equal(scope.eligible(bank, 'outward-components'), false);
});

test('extracted aerial source gate excludes aggregate mode without weakening ordinary source admission', () => {
  const scope = { planetMeshAggregate: true, compilationStopped: false, activeBank: { reliefSourceCapability: 'full' } };
  vm.runInNewContext(extractedFunction(read('rhi/webgpu-pro-pipelines.js'), 'canUseAerialFieldSource')
    + '\nthis.eligible=canUseAerialFieldSource;', scope);
  for (const capability of ['full', 'single-point-v3', 'point-pair-v3-v4']) {
    scope.activeBank = { reliefSourceCapability: capability }; assert.equal(scope.eligible(), false);
  }
  scope.activeBank = new Proxy({}, { get() { throw Error('aggregate gate must short-circuit'); } });
  assert.equal(scope.eligible(), false);
  scope.planetMeshAggregate = false;
  for (const capability of ['full', 'single-point-v3', 'point-pair-v3-v4']) {
    scope.activeBank = { reliefSourceCapability: capability }; assert.equal(scope.eligible(), true);
  }
  scope.activeBank = { reliefSourceCapability: 'overview-v1' }; assert.equal(scope.eligible(), false);
  scope.activeBank = { reliefSourceCapability: 'full' }; scope.compilationStopped = true;
  assert.equal(scope.eligible(), false);
});

test('extracted adaptive setter rejects aggregate enable before owner mutation but permits disabling', () => {
  const requested = []; let idleChecks = 0;
  const scope = { planetMeshAggregate: true, mutableRigidResources() { idleChecks++; },
    adaptiveAerialOwner: { setRequested(value) { requested.push(value); } } };
  const body = objectAt(read('rhi/webgpu.js'), 'setAdaptiveAerialFieldEnabled(enabled)');
  vm.runInNewContext('this.set=function(enabled)' + body + ';', scope);
  assert.throws(() => scope.set(true), /Aggregate geometry cannot use canonical aerial field/);
  assert.deepEqual(requested, []); assert.equal(idleChecks, 1);
  scope.set(false); assert.deepEqual(requested, [false]);
  scope.planetMeshAggregate = false; scope.set(true);
  assert.deepEqual(requested, [false, true]); assert.equal(idleChecks, 3);
});
