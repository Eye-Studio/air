import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {restoreSkyCameraAdmission} from './helpers/historical-sky-camera-admission.mjs';

const { ray, manifest, window: scope } = await loadRayTransport('glass');
const fn = (source, name) => scope.EngineWgslModuleSelector.functionRange(source, name).text;
const hash = source => createHash('sha256').update(source).digest('hex');
const legacySun = `  var sunColor = vec3f(1.0);
  if (u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }
  var sunVisible = 0.0;
  if (sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }`;
const guardedSun = `  var sunColor = vec3f(1.0);
  var sunVisible = 0.0;
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001 && sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }
  // Extinction cannot contribute when this bounce has no direct solar light.
  if (sunVisible != 0.0 && u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }`;
const profiles = [
  { worldGeometry: false, globalRelief: false, primaryWater: false },
  { worldGeometry: true, globalRelief: false, primaryWater: false },
  { worldGeometry: true, globalRelief: true, primaryWater: true },
];
const build = (pass, options = {}) => manifest.buildRayPassWGSL(ray, pass, { maxSpheres: 32, ...options });

test('atmosphere and exact historical sky projection retain reviewed bytes; point core changes only origin', () => {
  assert.equal(hash(ray.createRayAtmosphereWGSL()), 'f22edde1b8533bfabe864ae8a3e39228b4b68fb8ec763901517b768608bf58eb');
  assert.equal(hash(restoreSkyCameraAdmission(ray.createRaySkyWGSL())), '950badab4ee4aa874a81dd7128857ae4e194133738249cc95b95ba1a5fe5d7e4');
  const point = ray.createRayAtmosphereWGSL({ pointDiffuseSky: true });
  const exact = ray.createRayAtmosphereWGSL();
  assert.ok(point.startsWith(exact));
  assert.equal(fn(point, 'integrateAtmosphereSegmentAt')
    .replace('integrateAtmosphereSegmentAt(origin: vec3f, ', 'integrateAtmosphereSegment(')
    .replace(/\borigin\b/g, 'uCamPos()'), fn(exact, 'integrateAtmosphereSegment'));
  assert.match(fn(ray.createRaySkyWGSL({ pointDiffuseSky: true }), 'getDiffuseSkyColorAt'),
    /integrateAtmosphereSegmentAt\(origin, rd, -1.0, true\).rgb/);
});

test('physical estimator removes all three energy heuristics and point calls use secondary origins', () => {
  const legacy = ray.createRayShadingWGSL();
  const physical = ray.createRayShadingWGSL({ physicalIndirect: true });
  assert.equal(physical, legacy.replace(legacySun, guardedSun)
    .replace('return getDiffuseSkyColor(rd) * 1.15;', 'return getDiffuseSkyColor(rd);')
    .replace('  let sky = h.color * getDiffuseSkyColor(normalize(h.normal + sunDir * 0.18)) * 0.030;\n  return direct + sky;', '  return direct;')
    .replace('return diffuseSurface * indirect * (0.25 * 0.32);', 'return diffuseSurface * indirect * 0.25;'));
  for (const physicalIndirect of [false, true]) {
    const camera = ray.createRayShadingWGSL({ physicalIndirect });
    const point = ray.createRayShadingWGSL({ physicalIndirect, pointDiffuseSky: true });
    assert.equal(point, camera.replace('getDiffuseSkyColor(rd)', 'getDiffuseSkyColorAt(ro, rd)')
      .replace('getDiffuseSkyColor(normalize(h.normal + sunDir * 0.18))', 'getDiffuseSkyColorAt(pos, normalize(h.normal + sunDir * 0.18))'));
  }
});

test('default shading is original main bytes; physical shading is qualified root bytes', () => {
  assert.equal(hash(ray.createRayShadingWGSL()), 'c40238e5822ec69a75d9aa7963e8a6dd3c546d650ad4e52c6a37a52225bfbf91');
  assert.equal(ray.createRayShadingWGSL(), ray.createRayShadingWGSL({ physicalIndirect: false }));
  assert.equal(hash(ray.createRayShadingWGSL({ physicalIndirect: true })),
    'b94fdd9efc7e105b063570a5e72300e42cbbc77b8ed3ad50b8bbb62f7d540f0d');
  assert.equal(hash(ray.createRayShadingWGSL({ physicalIndirect: true, pointDiffuseSky: true })),
    'fce655d3b4afce5d30a40277c4dc3b91a5ed8c1d624ad8c0a7d9b90ff47fb95d');
});

test('only physical secondary Sun demand guards enable/intensity/cosine and defers extinction', () => {
  const legacy = fn(ray.createRayShadingWGSL(), 'secondaryBounceRadiance');
  assert.ok(legacy.includes(legacySun));
  assert.ok(!legacy.includes(guardedSun));
  const bounce = fn(ray.createRayShadingWGSL({ physicalIndirect: true }), 'secondaryBounceRadiance');
  assert.match(bounce, /if \(u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001 && sunDiff > 0.0001\) \{\s*sunVisible = indirectSunVisibility/);
  assert.match(bounce, /if \(sunVisible != 0.0 && u.atmosphereParams.z > 0.5\) \{\s*sunColor = sunAtmosphereColor\(pos\);/);
  assert.ok(bounce.indexOf('indirectSunVisibility(') < bounce.indexOf('sunAtmosphereColor('));
});

test('only indirect manifest role enables new point/energy defaults', () => {
  for (const profile of profiles) {
    const selected = build('indirect', profile);
    assert.equal(selected, build('indirect', { ...profile, pointDiffuseSky: true, physicalIndirect: true }));
    assert.match(selected, /fn getDiffuseSkyColorAt\(/);
    assert.match(selected, /fn integrateAtmosphereSegmentAt\(/);
    assert.doesNotMatch(selected, /fn integrateAtmosphereSegment\(|\* 1.15|0.25 \* 0.32/);
    const legacy = build('indirect', { ...profile, pointDiffuseSky: false, physicalIndirect: false });
    assert.notEqual(selected, legacy);
    assert.doesNotMatch(legacy, /fn getDiffuseSkyColorAt\(/);
    assert.match(legacy, /0.25 \* 0.32/);
    for (const [pass, descriptor] of Object.entries(manifest.PASSES)) {
      if (pass === 'indirect' || descriptor.status !== 'active') continue;
      const defaults = build(pass, profile);
      assert.equal(defaults, build(pass, { ...profile, pointDiffuseSky: false, physicalIndirect: false }), pass);
      assert.equal(defaults, build(pass, { ...profile, pointDiffuseSky: true, physicalIndirect: true }), pass);
    }
  }
});

test('manifest topology has no unrelated output/aperture additions', () => {
  for (const name of ['apertureVisibility', 'outputRadiance', 'outputResolved', 'outputResolvedReactive']) {
    assert.equal(manifest.PASSES[name], undefined, name);
  }
  for (const pass of Object.values(manifest.PASSES)) {
    if (!pass.chunks) continue;
    for (const chunk of pass.chunks) assert.ok(!chunk.args?.includes('finishToneOptions'));
  }
});

test('malformed new options reject in factories and all manifest roles', () => {
  for (const value of [null, 0, 1, 'true', {}, []]) {
    for (const name of ['createRayAtmosphereWGSL', 'createRaySkyWGSL', 'createRayShadingWGSL']) {
      assert.throws(() => ray[name]({ pointDiffuseSky: value }), /boolean/);
    }
    assert.throws(() => ray.createRayShadingWGSL({ physicalIndirect: value }), /boolean/);
    for (const pass of ['trace', 'direct', 'indirect', 'output']) {
      assert.throws(() => build(pass, { pointDiffuseSky: value }), /boolean/);
      assert.throws(() => build(pass, { physicalIndirect: value }), /boolean/);
    }
  }
});
