import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createHistoricalRgbProvider } from './helpers/historical-rgb-provider.mjs';
import { registerSunlessAtmosphere, useSunlessAtmosphere } from '../shaders/webgpu/sunless-atmosphere.mjs';
import { buildResolvedSkySource } from '../shaders/webgpu/sky-query-resolved.mjs';

// Source-generation contracts only, not WGSL compilation or GPU acceptance.
const h = await loadRayTransport('direct');
const range = h.window.EngineWgslModuleSelector.functionRange;
const historical = createHistoricalRgbProvider(h);
const runtime = h.manifest.createRuntimeRaySourceProvider(h.ray);
const guard = /if \(solarIrradiance\(u\.sunDirIntensity\.w\) > 0\.0\)/g;

for (const pointDiffuseSky of [false, true]) {
  test(`runtime RGB is exactly the historical provider plus sunless policy, point=${pointDiffuseSky}`, () => {
    const options = Object.freeze({ pointDiffuseSky });
    const before = historical.createRayAtmosphereWGSL(options);
    const actual = runtime.createRayAtmosphereWGSL(options);
    assert.notEqual(actual, before, 'nonvacuous policy application');
    assert.equal(actual, useSunlessAtmosphere(before, range));
    const names = ['integrateAtmosphereSegment', ...(pointDiffuseSky ? ['integrateAtmosphereSegmentAt'] : [])];
    assert.equal([...actual.matchAll(guard)].length, names.length);
    for (const name of names) {
      const body = range(actual, name).text;
      assert.match(body, /-> AtmosphereTransport \{/);
      assert.equal([...body.matchAll(guard)].length, 1);
      assert.equal([...body.matchAll(/\bopticalDepthToSun\s*\(/g)].length, 1);
      assert.match(body, /transView = transView \* segmentTransmittance;/);
    }
    assert.equal(h.ray.atmosphereSourceDemandRevision, undefined);
    assert.equal(historical.atmosphereSourceDemandRevision, undefined);
  });
}

test('registered policy preserves every other factory and metadata by identity', () => {
  const metadata = Object.freeze({ purpose: 'preservation witness' });
  const symbol = Symbol('provider metadata');
  const input = Object.freeze({ ...historical, metadata, [symbol]: metadata });
  const before = Reflect.ownKeys(input).map(key => [key, input[key]]);
  const provider = h.window.EngineSunlessAtmosphere.createProvider(input);
  assert.deepEqual(new Set(Reflect.ownKeys(provider)), new Set([...Reflect.ownKeys(input), 'atmosphereSourceDemandRevision']));
  for (const [key, value] of before) {
    assert.equal(input[key], value, `input remains unchanged: ${String(key)}`);
    if (key !== 'createRayAtmosphereWGSL') assert.equal(provider[key], value, String(key));
  }
  assert.notEqual(provider.createRayAtmosphereWGSL, input.createRayAtmosphereWGSL);
  assert.equal(provider.atmosphereSourceDemandRevision, 'zero-source-v1');
  assert.ok(Object.keys(input).filter(key => typeof input[key] === 'function').length > 20);
});

test('runtime retains historical metadata and unwrapped factories', () => {
  const rgbWrapped = new Set(['createRayAtmosphereWGSL', 'createRaySkyWGSL', 'createRayProEffectsAtmosWGSL',
    'createRayShadingWGSL', 'createRayRenderWGSL', 'createAtmosphereResolvedSkyWGSL',
    'createAtmosphereCooperativeCompositePassWGSL', 'createRayStarsWGSL']);
  assert.deepEqual(Reflect.ownKeys(runtime), [...Reflect.ownKeys(historical), 'atmosphereSourceDemandRevision']);
  for (const key of Reflect.ownKeys(historical)) {
    if (!rgbWrapped.has(key)) assert.equal(runtime[key], historical[key], String(key));
  }
  assert.equal(runtime.stellarSourceRevision, 'radiometric-v2');
  assert.equal(runtime.atmosphereTransmissionRevision, 'rgb-v1');
  for (const [name, args] of [
    ['createRayStarsWGSL', []], ['createRaySkyWGSL', []],
    ['createRayProEffectsAtmosWGSL', []], ['createRayShadingWGSL', []], ['createRayRenderWGSL', []],
    ['createAtmosphereResolvedSkyWGSL', ['resolvedSky']],
  ]) assert.equal(runtime[name](...args), historical[name](...args), name);
});

test('cooperative API and generated sources are unchanged by sunless registration', () => {
  const provider = h.window.EngineSunlessAtmosphere.createProvider(historical);
  const names = Object.keys(historical).filter(name => /Cooperative|Quadrature/.test(name));
  assert.ok(names.includes('createAtmosphereCooperativeCompositePassWGSL'));
  assert.ok(names.includes('createAtmosphereCooperativeEntryWGSL'));
  for (const name of names) assert.equal(provider[name], historical[name], name);
  for (const options of [{ skyQueries: false }, { skyQueries: true }]) {
    assert.equal(runtime.createAtmosphereCooperativeEntryWGSL(options), historical.createAtmosphereCooperativeEntryWGSL(options));
  }
  assert.equal(runtime.createAtmosphereQuadratureWGSL(), historical.createAtmosphereQuadratureWGSL());
  assert.deepEqual(runtime.getAtmosphereCooperativeDispatch(32, 16), historical.getAtmosphereCooperativeDispatch(32, 16));
});

test('resolved-query adapter retains the guarded RGB integral without adding a query', () => {
  const source = runtime.createRayAtmosphereWGSL({ pointDiffuseSky: true }) + runtime.createRaySkyWGSL();
  const resolved = buildResolvedSkySource(source, h.window.EngineWgslModuleSelector);
  assert.equal(resolved.slice(0, source.length), source);
  const integral = range(resolved, 'bodyQueryIntegrateAtmosphereSegment').text;
  assert.equal([...integral.matchAll(guard)].length, 1);
  assert.equal([...integral.matchAll(/\bbodyQueryOpticalDepthToSun\s*\(/g)].length, 1);
  assert.doesNotMatch(integral, /\b(?:intersectGravityBody|opticalDepthToSun)\s*\(/);
  const restored = integral
    .replace('fn bodyQueryIntegrateAtmosphereSegment(', 'fn integrateAtmosphereSegment(')
    .replace(', recordIndex: u32)', ')')
    .replace('skyFirstRoots[recordIndex * 2u]', 'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)')
    .replace('bodyQueryOpticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight, skyVolumeRoots[recordIndex * 12u + u32(i)])',
      'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)');
  assert.equal(restored, range(source, 'integrateAtmosphereSegment').text);
  const sky = range(resolved, 'bodyQuerySkyColor').text;
  assert.match(sky, /stars \* atmosphere\.transmission \+ atmosphere\.scatter/);
  assert.equal([...sky.matchAll(/\bbodyQueryIntegrateAtmosphereSegment\s*\(/g)].length, 1);
  assert.equal([...sky.matchAll(/\bbodyQueryOpticalDepthToSun\s*\(/g)].length, 1);
  const supplied = runtime.createAtmosphereResolvedSkyWGSL('resolvedSky');
  assert.match(supplied, /atmosphere: AtmosphereTransport/);
  assert.doesNotMatch(supplied, /\b(?:opticalDepthToSun|integrateAtmosphereSegment|intersectGravityBody)\s*\(/);
});

test('policy forwards factory arguments unchanged', () => {
  const options = Object.freeze({ pointDiffuseSky: true });
  const extra = Object.freeze({ witness: true });
  const source = historical.createRayAtmosphereWGSL(options);
  let received;
  const provider = h.window.EngineSunlessAtmosphere.createProvider({ createRayAtmosphereWGSL(...args) {
    received = args;
    return source;
  } });
  assert.equal(provider.createRayAtmosphereWGSL(options, extra), useSunlessAtmosphere(source, range));
  assert.equal(received[0], options);
  assert.equal(received[1], extra);
});

test('registration rejects missing hosts and duplicate registration without replacement', () => {
  for (const host of [undefined, null, false, 0, 'host', () => {}])
    assert.throws(() => registerSunlessAtmosphere(host), /host required/i);
  const scope = {};
  registerSunlessAtmosphere(scope);
  const policy = scope.EngineSunlessAtmosphere;
  assert.ok(Object.isFrozen(policy));
  assert.throws(() => registerSunlessAtmosphere(scope), /already registered/i);
  assert.equal(scope.EngineSunlessAtmosphere, policy);
});

test('provider rejects missing selectors, invalid providers, and already-applied policy', () => {
  const scope = {};
  registerSunlessAtmosphere(scope);
  const policy = scope.EngineSunlessAtmosphere;
  for (const selector of [undefined, {}, { functionRange: null }, { functionRange: 1 }]) {
    scope.EngineWgslModuleSelector = selector;
    assert.throws(() => policy.createProvider(historical), /selector missing/i);
  }
  scope.EngineWgslModuleSelector = { functionRange: range };
  for (const provider of [undefined, null, {}, { createRayAtmosphereWGSL: 1 }])
    assert.throws(() => policy.createProvider(provider), /source provider required/i);
  const applied = policy.createProvider(historical);
  assert.throws(() => policy.createProvider(applied), /already applied/i);
  const unmarked = { ...historical, createRayAtmosphereWGSL: applied.createRayAtmosphereWGSL };
  assert.throws(() => policy.createProvider(unmarked).createRayAtmosphereWGSL(), /contract|already|applied/i);
});

test('manifest fails closed when the registered demand policy is unavailable', () => {
  for (const policy of [undefined, {}, { createProvider: 1 }]) {
    const window = { ...h.window, EngineSunlessAtmosphere: policy };
    vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-pass-manifest.js', import.meta.url), 'utf8'), { window });
    assert.throws(() => window.EngineRayPassManifest.createRuntimeRaySourceProvider(h.ray), /source demand policy missing/i);
  }
});

for (const [path, host] of [['../env/browser/modules.mjs', 'window'], ['../native/tools/assemble-shaders.mjs', 'ctx.window']]) {
  test(`${path} registers the shared policy exactly once`, () => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /import\s*\{\s*registerSunlessAtmosphere\s*\}\s*from\s*['"]\.\.\/\.\.\/shaders\/webgpu\/sunless-atmosphere\.mjs['"]/);
    const call = `registerSunlessAtmosphere(${host});`;
    assert.equal(source.split(call).length, 2);
    if (host === 'ctx.window') assert.ok(source.indexOf(call) < source.indexOf('manifest.createRuntimeRaySourceProvider(rawRay)'));
  });
}
