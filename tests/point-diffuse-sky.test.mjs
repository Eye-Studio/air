import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, window: scope } = await loadRayTransport('specular');
const selector = scope.EngineWgslModuleSelector;
const fn = (source, name) => selector.functionRange(source, name).text;
const hash = source => createHash('sha256').update(source).digest('hex');
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false };
const build = (pass, more = {}) => manifest.buildRayPassWGSL(ray, pass, { ...params, ...more });

test('default atmosphere and sky factories retain pinned legacy output', () => {
  for (const [name, pin] of [
    ['createRayAtmosphereWGSL', 'f22edde1b8533bfabe864ae8a3e39228b4b68fb8ec763901517b768608bf58eb'],
    ['createRaySkyWGSL', '950badab4ee4aa874a81dd7128857ae4e194133738249cc95b95ba1a5fe5d7e4'],
  ]) {
    assert.equal(hash(ray[name]()), pin, name);
    assert.equal(ray[name](), ray[name]({ pointDiffuseSky: false }), name);
  }
  assert.equal(ray.createRayShadingWGSL(), ray.createRayShadingWGSL({ pointDiffuseSky: false }));
});

test('point atmosphere core is the exact canonical tree with only four origin substitutions', () => {
  const legacy = ray.createRayAtmosphereWGSL();
  const point = ray.createRayAtmosphereWGSL({ pointDiffuseSky: true });
  assert.ok(point.startsWith(legacy));
  const original = fn(legacy, 'integrateAtmosphereSegment');
  const added = fn(point, 'integrateAtmosphereSegmentAt');
  assert.equal(original.split('uCamPos()').length - 1, 4);
  assert.equal(added.replace('integrateAtmosphereSegmentAt(origin: vec3f, ', 'integrateAtmosphereSegment(')
    .replace(/\borigin\b/g, 'uCamPos()'), original);
  assert.equal(point.slice(legacy.length).trim(), added.trim());
  for (const name of ['integrateAtmosphere', 'integrateAtmosphereToResolvedSurface'])
    assert.equal(fn(point, name), fn(legacy, name));
  assert.match(fn(point, 'integrateAtmosphere'), /integrateAtmosphereSegment\(rd, maxDist, true\)/);
  assert.match(fn(point, 'integrateAtmosphereToResolvedSurface'), /integrateAtmosphereSegment\(rd, surfaceDist, false\)/);
});

test('point sky wrapper preserves enable and body-clipping policy without modifying camera wrappers', () => {
  for (const proPrimarySkyMiss of [false, true]) {
    const legacy = ray.createRaySkyWGSL({ proPrimarySkyMiss });
    const point = ray.createRaySkyWGSL({ proPrimarySkyMiss, pointDiffuseSky: true });
    const added = fn(point, 'getDiffuseSkyColorAt');
    assert.equal(added.replace(/\s+/g, ' ').trim(),
      'fn getDiffuseSkyColorAt(origin: vec3f, rd: vec3f) -> vec3f { if (u.atmosphereParams.z < 0.5) { return vec3f(0.0); } return integrateAtmosphereSegmentAt(origin, rd, -1.0, true).rgb; }');
    assert.equal(point.replace('\n' + added + '\n', ''), legacy);
  }
});

test('shading changes only the two secondary sky origins, with exact reversal', () => {
  const legacy = ray.createRayShadingWGSL();
  const point = ray.createRayShadingWGSL({ pointDiffuseSky: true });
  const before = fn(legacy, 'secondaryBounceRadiance');
  const after = fn(point, 'secondaryBounceRadiance');
  assert.equal(after, before.replace('getDiffuseSkyColor(rd)', 'getDiffuseSkyColorAt(ro, rd)')
    .replace('getDiffuseSkyColor(normalize(', 'getDiffuseSkyColorAt(pos, normalize('));
  assert.equal(point.replace(after, before), legacy);
});

test('manifest enables only indirect and selected indirect prunes the camera integration core', () => {
  const current = build('indirect');
  assert.equal(current, build('indirect', { pointDiffuseSky: true }));
  const legacy = build('indirect', { pointDiffuseSky: false });
  assert.notEqual(current, legacy);
  assert.match(current, /fn integrateAtmosphereSegmentAt\(/);
  assert.match(current, /fn getDiffuseSkyColorAt\(/);
  assert.doesNotMatch(current, /fn (?:integrateAtmosphereSegment|integrateAtmosphere|getDiffuseSkyColor)\(/);
  assert.doesNotMatch(legacy, /\b(?:integrateAtmosphereSegmentAt|getDiffuseSkyColorAt)\b/);
  for (const [pass, descriptor] of Object.entries(manifest.PASSES)) {
    if (pass === 'indirect' || descriptor.status !== 'active') continue;
    for (const profile of [
      { worldGeometry: false, globalRelief: false, primaryWater: false },
      { worldGeometry: true, globalRelief: false, primaryWater: false },
      { worldGeometry: true, globalRelief: true, primaryWater: true },
    ]) {
      assert.equal(build(pass, { ...profile, pointDiffuseSky: true }),
        build(pass, { ...profile, pointDiffuseSky: false }), pass);
      assert.equal(build(pass, profile), build(pass, { ...profile, pointDiffuseSky: false }), pass + ' default');
    }
  }
});

test('factories and manifest reject malformed pointDiffuseSky options instead of coercing', () => {
  for (const pointDiffuseSky of [null, 0, 1, 'true', {}, []]) {
    for (const name of ['createRayAtmosphereWGSL', 'createRaySkyWGSL', 'createRayShadingWGSL'])
      assert.throws(() => ray[name]({ pointDiffuseSky }), /boolean/i, name);
    for (const pass of ['indirect', 'trace', 'output'])
      assert.throws(() => build(pass, { pointDiffuseSky }), /boolean/i, pass);
  }
});
