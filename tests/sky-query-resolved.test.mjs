import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildResolvedSkySource } from '../shaders/webgpu/sky-query-resolved.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, globalRelief: true,
  reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true,
});
const base = graph.files['specular-solar-lighting.wgsl'];
const output = buildResolvedSkySource(base, selector);
const fn = (source, name) => selector.functionRange(source, name).text;
const optical = fn(output, 'bodyQueryOpticalDepthToSun');
const integration = fn(output, 'bodyQueryIntegrateAtmosphereSegment');
const sky = fn(output, 'bodyQuerySkyColor');

test('appends only three cloned functions and leaves all original bytes untouched', () => {
  assert.equal(output.slice(0, base.length), base);
  const appended = output.slice(base.length);
  assert.equal(appended, `\n${optical}\n${integration}\n${sky}\n`);
  for (const name of ['opticalDepthToSun', 'integrateAtmosphereSegment', 'getSkyColorInternal',
    'specularMain', 'specularSolarLight']) {
    assert.equal(fn(output, name), fn(base, name), name);
  }
  assert.doesNotMatch(appended, /@(?:group|binding|compute)|var<storage|struct /);
  assert.doesNotMatch(appended, /\b(?:intersectGravityBody|opticalDepthToSun|integrateAtmosphereSegment)\s*\(/);
});

test('optical clone changes only signature and removes the two root-setup lines', () => {
  const restored = optical
    .replace('fn bodyQueryOpticalDepthToSun(', 'fn opticalDepthToSun(')
    .replace(', blocked: f32)', ')')
    .replace(' -> f32 {\n', ' -> f32 {\n  let up = normalize(pos - uBodyCenter());\n  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n');
  assert.equal(restored, fn(base, 'opticalDepthToSun'));
  assert.match(optical, /if \(blocked > 0\.0\) \{\n    return -1\.0;/);
  assert.match(optical, /for \(var i = 0; i < 4; i = i \+ 1\)/);
  assert.doesNotMatch(optical, /\blet (?:up|blocked)\b/);
});

test('integration preserves every clipping, sample and sequential reduction byte', () => {
  const restored = integration
    .replace('fn bodyQueryIntegrateAtmosphereSegment(', 'fn integrateAtmosphereSegment(')
    .replace(', recordIndex: u32)', ')')
    .replace('skyFirstRoots[recordIndex * 2u]', 'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)')
    .replace('bodyQueryOpticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight, skyVolumeRoots[recordIndex * 12u + u32(i)])',
      'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)');
  assert.equal(restored, fn(base, 'integrateAtmosphereSegment'));
  assert.match(integration, /if \(traceBody\) \{\n    let bodyHit = skyFirstRoots\[recordIndex \* 2u\];/);
  assert.match(integration, /for \(var i = 0; i < 12; i = i \+ 1\)/);
  assert.equal(integration.split('skyVolumeRoots[recordIndex * 12u + u32(i)]').length, 2);
});

test('sky preserves every other byte including clouds, glare and atmosphere guards', () => {
  const restored = sky
    .replace('fn bodyQuerySkyColor(', 'fn getSkyColorInternal(')
    .replace(', recordIndex: u32)', ')')
    .replace('skyFirstRoots[recordIndex * 2u]', 'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)')
    .replace('bodyQueryOpticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun, skyFirstRoots[recordIndex * 2u + 1u])',
      'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)')
    .replace('bodyQueryIntegrateAtmosphereSegment(rd, bodyBlockRay, false, recordIndex)',
      'integrateAtmosphereSegment(rd, bodyBlockRay, false)');
  assert.equal(restored, fn(base, 'getSkyColorInternal'));
  assert.equal(sky.split('skyFirstRoots[recordIndex * 2u + 1u]').length, 2);
  assert.match(sky, /if \(allowClouds > 0\.5\)/);
});

test('caller-supplied root declarations are accepted and never duplicated', () => {
  const declarations = 'var<private> skyFirstRoots: array<f32, 2>;\nvar<private> skyVolumeRoots: array<f32, 12>;\n';
  const result = buildResolvedSkySource(declarations + base, selector);
  assert.ok(result.startsWith(declarations + base));
  assert.equal(result.split('var<private> skyFirstRoots:').length, 2);
  assert.equal(result.split('var<private> skyVolumeRoots:').length, 2);
});

test('missing, duplicated and changed replacement sites fail closed', () => {
  const sites = [
    'fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {',
    'fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {',
    'fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {',
    '  let up = normalize(pos - uBodyCenter());\n',
    '  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n',
    'intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)',
    'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
    'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)',
    'integrateAtmosphereSegment(rd, bodyBlockRay, false)',
  ];
  for (const site of sites) {
    assert.ok(base.includes(site), site);
    assert.throws(() => buildResolvedSkySource(base.replace(site, site.replace('(', '(0, ')), selector),
      /source contract changed|Expected one/, site);
    assert.throws(() => buildResolvedSkySource(base.replace(site, ''), selector),
      /source contract changed|Expected one|Unclosed/, site);
    assert.throws(() => buildResolvedSkySource(base.replace(site, `${site}\n${site}`), selector),
      /source contract changed|Expected one|Unclosed/, site);
  }
});

test('namespaces, extra root calls and repeat application fail closed', () => {
  for (const name of ['bodyQueryOpticalDepthToSun', 'bodyQueryIntegrateAtmosphereSegment', 'bodyQuerySkyColor']) {
    assert.throws(() => buildResolvedSkySource(`const ${name} = 1u;\n${base}`, selector), /namespace collision/);
  }
  for (const original of ['opticalDepthToSun', 'integrateAtmosphereSegment', 'getSkyColorInternal']) {
    const body = fn(base, original);
    for (const name of ['recordIndex', 'skyFirstRoots', 'skyVolumeRoots']) {
      const mutation = base.replace(body, body.replace('{', `{\n  let ${name} = 0u;`));
      assert.throws(() => buildResolvedSkySource(mutation, selector), /namespace collision/);
    }
    const mutation = base.replace(body, body.replace('{', '{\n  let extra = intersectGravityBody(vec3f(0.0), vec3f(1.0));'));
    assert.throws(() => buildResolvedSkySource(mutation, selector), /unresolved call/);
    assert.throws(() => buildResolvedSkySource(`${base}\n${body}`, selector), /Expected one/);
  }
  assert.throws(() => buildResolvedSkySource(output, selector), /namespace collision/);
  assert.throws(() => buildResolvedSkySource(base.replace('  return od;', '  return od + up.x;'), selector), /optical up usage/);
});

test('invalid source or selector is rejected', () => {
  for (const value of [null, undefined, 12, {}]) {
    assert.throws(() => buildResolvedSkySource(value, selector), /requires source/);
  }
  for (const value of [null, undefined, {}, { functionRange: 1 }]) {
    assert.throws(() => buildResolvedSkySource(base, value), /functionRange/);
  }
});
