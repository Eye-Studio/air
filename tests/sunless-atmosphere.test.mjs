import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useSunlessAtmosphere } from '../shaders/webgpu/sunless-atmosphere.mjs';
import { createHistoricalRgbProvider } from './helpers/historical-rgb-provider.mjs';

// Source contracts only: no WGSL compiler, GPU, image or timing evidence.
const h = await loadRayTransport('direct');
const range = h.window.EngineWgslModuleSelector.functionRange;
const runtime = createHistoricalRgbProvider(h);
const call = '    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);';
const guarded = `    var odSun = -1.0;
    // A zero source cannot scatter; the ordered view-extinction loop still runs.
    if (solarIrradiance(u.sunDirIntensity.w) > 0.0) {
      odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    }`;
const names = ['integrateAtmosphereSegment', 'integrateAtmosphereSegmentAt'];
const count = (source, pattern) => [...source.matchAll(pattern)].length;

for (const [revision, provider, resultType] of [
  ['raw vec4', h.ray, 'vec4f'], ['runtime RGB', runtime, 'AtmosphereTransport'],
]) for (const pointDiffuseSky of [false, true]) {
  const source = provider.createRayAtmosphereWGSL({ pointDiffuseSky });
  const label = `${revision}, pointDiffuseSky=${pointDiffuseSky}`;
  test(`${label}: only solar query is guarded; enabled math and extinction are unchanged`, () => {
    const after = useSunlessAtmosphere(source, range);
    const activeNames = pointDiffuseSky ? names : names.slice(0, 1);
    assert.equal(count(after, /if \(solarIrradiance\(u.sunDirIntensity.w\) > 0.0\)/g), activeNames.length);
    for (const name of activeNames) {
      const beforeFn = range(source, name).text;
      const afterFn = range(after, name).text;
      assert.ok(beforeFn.includes(`-> ${resultType} {`));
      assert.equal(afterFn.split(guarded).length, 2, 'one narrow guard, no density/scattering/return inside it');
      assert.equal(afterFn.replace(guarded, call), beforeFn, 'all enabled-path expressions retained byte-for-byte');
      assert.equal(count(afterFn, /\bopticalDepthToSun\s*\(/g), 1);
      assert.match(afterFn, /for \(var i = 0; i < 12; i = i \+ 1\)/);
      assert.match(afterFn, /let density = atmosphereDensity\(samplePos, scaleHeight\);/);
      assert.match(afterFn, /let segmentTransmittance = exp\(-extinction \* density \* stepLen\);/);
      assert.match(afterFn, /if \(odSun >= 0.0\) \{/);
      assert.match(afterFn, /scatter = scatter \+ transView \* transSun \* segmentScatter \* solarIrradiance\(u.sunDirIntensity.w\);/);
      assert.match(afterFn, /transView = transView \* segmentTransmittance;/);
    }
    assert.equal(after.replaceAll(guarded, call), source, 'no other helper, signature or resource declaration changes');
    assert.doesNotMatch(after, /@(?:group|binding)\s*\(/);
    assert.throws(() => useSunlessAtmosphere(after, range), /contract|already|applied/i);
  });

  for (const name of pointDiffuseSky ? names : names.slice(0, 1)) {
    const original = range(source, name).text;
    const mutate = replacement => source.replace(original, replacement);
    const cases = [
      ['changed parameter type', original.replace('maxDist: f32', 'maxDist: u32')],
      ['changed parameter list', original.replace('traceBody: bool)', 'traceBody: bool, extra: f32)')],
      ['changed return type', original.replace(`-> ${resultType} {`, '-> vec3f {')],
      ['missing solar call', original.replace(call, '    let odSun = 0.0;')],
      ['changed solar arguments', original.replace('opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
        'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight * 2.0)')],
      ['identical duplicate call', original.replace(call, `${call}\n${call}`)],
      ['non-identical duplicate call', original.replace(call,
        `${call}\n    let extraSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);`)],
    ];
    for (const [reason, changed] of cases) test(`${label}: rejects ${name} ${reason}`, () => {
      assert.notEqual(changed, original, 'negative control actually mutates source');
      assert.throws(() => useSunlessAtmosphere(mutate(changed), range), /contract|unsupported|expected/i);
    });
    test(`${label}: rejects duplicate ${name} definitions`, () => {
      assert.throws(() => useSunlessAtmosphere(`${source}\n${original}`, range), /expected|contract/i);
    });
  }
}

test('zero-source predicate is radiometric, not Sun elevation or a night-horizon approximation', () => {
  const header = runtime.createRayHeaderWGSL(32);
  const irradiance = range(header, 'solarIrradiance').text;
  assert.match(irradiance, /return max\(intensity, 0.0\) \* SOLAR_IRRADIANCE_PER_UNIT;/);
  assert.match(header, /const SOLAR_IRRADIANCE_PER_UNIT: f32 = SOLAR_DIFFUSE_PER_UNIT \* 3.141592653589793;/);
  assert.match(header, /const SOLAR_DIFFUSE_PER_UNIT: f32 = 0.06;/);
  assert.doesNotMatch(guarded, /dot\(|localUp|horizon|sunDirIntensity\.xyz|return/);
});

test('post-assembly candidate before final pruning preserves existing resources and all other source', () => {
  const source = h.manifest.buildRayPassWGSL(runtime, 'direct', {
    maxSpheres: 32, pointDiffuseSky: true, clouds: false, pruneStageFunctions: false,
  });
  const after = useSunlessAtmosphere(source, range);
  assert.ok(count(source, /@binding\s*\(/g) > 0, 'nonvacuous resource witness');
  assert.deepEqual(after.match(/@(?:group|binding)\s*\([^)]*\)/g), source.match(/@(?:group|binding)\s*\([^)]*\)/g));
  assert.equal(after.replaceAll(guarded, call), source);
  assert.throws(() => useSunlessAtmosphere(after, range), /contract|already|applied/i);
});

test('invalid inputs and missing canonical integral fail closed', () => {
  for (const source of ['', 'fn unrelated() {}', 'fn integrateAtmosphereSegmentAtExtra() {}']) {
    assert.throws(() => useSunlessAtmosphere(source, range), /integral|required/i);
  }
  for (const source of [null, undefined, 0, {}]) {
    assert.throws(() => useSunlessAtmosphere(source, range), /required/i);
  }
  assert.throws(() => useSunlessAtmosphere('fn unrelated() {}', null), /required/i);
});
