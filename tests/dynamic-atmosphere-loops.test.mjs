import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  dynamicAtmosphereLoops,
  dynamicAtmosphereFrame,
} from './helpers/dynamic-atmosphere-loops.mjs';
import { deriveSceneAbi } from '../native/tools/scene-abi.mjs';
import vm from 'node:vm';
const { ray, manifest } = await loadRayTransport('direct');
const canonical = ray.createRayAtmosphereWGSL();

test('candidate changes loop bounds/divisors only, preserves visibility and transport equations', () => {
  const candidate = dynamicAtmosphereLoops(canonical);
  assert.match(candidate, /i < viewSampleCount/);
  assert.match(candidate, /i < solarSampleCount/);
  assert.match(candidate, /let blocked = intersectGravityBody/);
  assert.match(candidate, /let odSun = opticalDepthToSun/);
  assert.match(candidate, /transView = transView \* segmentTransmittance/);
  assert.throws(() => dynamicAtmosphereLoops(candidate), /policy changed/);
  assert.throws(
    () => dynamicAtmosphereLoops(canonical.replace('i < 12;', 'i < 11;')),
    /policy changed/,
  );
  assert.equal(
    ray.createRayAtmosphereWGSL(),
    canonical,
    'ordinary source is not promoted before cost gate',
  );
});

test('candidate frame appends one named vec4 and preserves every existing ABI offset', () => {
  const original = ray.createRayHeaderWGSL(32, true);
  const extended = dynamicAtmosphereFrame(original);
  const before = deriveSceneAbi(original),
    after = deriveSceneAbi(extended);
  assert.equal(before.structs.FrameUniforms.sizeBytes, 512);
  assert.equal(after.structs.FrameUniforms.sizeBytes, 528);
  assert.deepEqual(
    after.structs.FrameUniforms.members.slice(0, -1),
    before.structs.FrameUniforms.members,
  );
  assert.equal(after.structs.FrameUniforms.members.at(-1).name, 'transportSamples');
  assert.equal(after.structs.FrameUniforms.members.at(-1).offsetBytes, 512);
  assert.throws(() => dynamicAtmosphereFrame(extended), /policy changed/);
});

test('same bounded candidate applies to real dry-world Direct prepare and Atmosphere', () => {
  const params = {
    maxSpheres: 32,
    worldGeometry: true,
    primaryWater: false,
    lineLighting: false,
    globalRelief: true,
  };
  const prepare = manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
  const atmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
  for (const source of [prepare, atmosphere]) {
    const candidate = dynamicAtmosphereFrame(dynamicAtmosphereLoops(source));
    assert.match(candidate, /transportSamples: vec4f/);
    assert.match(candidate, /fn intersectGlobalReliefDistance/);
    assert.match(candidate, /GLOBAL_RELIEF_MAX_STEPS: i32 = 192/);
    assert.equal(candidate.match(/fn atmosphereViewSampleCount/g).length, 1);
  }
});

test('zero and malformed budgets keep canonical sample counts; explicit counts are bounded integers', () => {
  const source = dynamicAtmosphereLoops(canonical);
  for (const [name, axis, maximum] of [
    ['atmosphereViewSampleCount', 'x', 12],
    ['atmosphereSolarSampleCount', 'y', 4],
  ]) {
    const body = source.match(new RegExp(`fn ${name}\\(\\) -> i32 \\{([\\s\\S]*?)\\n\\}`))[1];
    const run = (value) => {
      const scope = {
        u: { transportSamples: { [axis]: value } },
        floor: Math.floor,
        i32: Math.trunc,
      };
      vm.runInNewContext(`function count(){${body}} result=count();`, scope);
      return scope.result;
    };
    for (const value of [0, -1, NaN, Infinity, -Infinity, maximum + 1, 1.5])
      assert.equal(run(value), maximum);
    for (let value = 1; value <= maximum; value++) assert.equal(run(value), value);
  }
});