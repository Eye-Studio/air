import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result, manifest, ray, lightingBuilder } = await loadRayTransport('direct');
const three = ['direct-prepare.wgsl', 'direct-lighting.wgsl', 'direct-compose.wgsl'];
const four = [
  'direct-prepare.wgsl', 'direct-lighting.wgsl',
  'direct-solar-lighting.wgsl', 'direct-compose.wgsl',
];
const five = [...four.slice(0,2),'direct-solar-visibility.wgsl',...four.slice(2)];

function clone(graph) {
  return JSON.parse(JSON.stringify(graph));
}

function abiCore(m) {
  return clone({
    entryPoint: m.entryPoint,
    workgroupSize: m.workgroupSize,
    layouts: m.layouts,
    bytesPerPixel: m.bytesPerPixel,
    bindingGroup: m.binding?.group,
    bindingIndex: m.binding?.binding,
  });
}

function assertMainGuards(wgsl, leafCall) {
  const main = builder.functionRange(wgsl, 'directMain').text;
  assert.match(main, /base\.modeSky > 0\.5 \|\|[\s\S]*base\.modeRing > 0\.5/);
  assert.match(main, /select\(1u, u32\([\s\S]*\.rayCount\) \* 2u, waterMode\)/);
  assert.match(main, /leafIndex < leafCount/);
  assert.match(main, new RegExp(`${leafCall}\\(leaf, waterMode\\)`));
}

test('raw direct generator stays three stages and 816B ABI', () => {
  assert.deepEqual(Object.keys(result.files), three);
  assert.deepEqual(Array.from(result.manifest.stages), three);
  assert.equal(result.manifest.stageOrder.join(','), 'prepare,lighting,compose');
  assert.equal(result.manifest.bytesPerPixel, 816);
  assert.equal(builder.createTiledDirectTransport(result).manifest.bytesPerPixel, 816);
});

test('DIRECT stages insert directSolarLighting before compose', () => {
  assert.deepEqual(Array.from(manifest.DIRECT_TRANSPORT_STAGES, (s) => s.id),
    ['directPrepare', 'directLighting', 'directSolarVisibility', 'directSolarLighting', 'directCompose']);
  assert.deepEqual(Array.from(manifest.DIRECT_TRANSPORT_STAGES, (s) => s.file), five);
});

test('splitLightingStage(direct) does not mutate raw graph and keeps 816B ABI', () => {
  const input = clone(result);
  const before = JSON.stringify(input);
  const split = lightingBuilder.splitLightingStage(input, 'direct');
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(Object.keys(result.files), three);
  assert.deepEqual(Object.keys(split.files), four);
  assert.deepEqual(Array.from(split.manifest.stages), four);
  assert.equal(split.manifest.bytesPerPixel, 816);
  assert.deepEqual(abiCore(split.manifest), abiCore(result.manifest));
});

test('buildDirectTransportWGSL returns prepare/lighting/solar/compose with local/solar policy', () => {
  const production = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32 });
  assert.deepEqual(Object.keys(production.files), five);
  assert.deepEqual(Array.from(production.manifest.stages), five);
  assert.equal(production.manifest.bytesPerPixel, 816);
  assert.deepEqual(abiCore(production.manifest), abiCore(result.manifest));
  assert.deepEqual(Object.keys(result.files), three, 'raw generator untouched');

  const localWGSL = production.files['direct-lighting.wgsl'];
  const solarWGSL = production.files['direct-solar-lighting.wgsl'];
  assert.doesNotMatch(localWGSL, /\bsunAtmosphereColor\b|\bcloudOpticalDepth\b/);
  assert.doesNotMatch(solarWGSL, /\bheadlampShadow\b|\bshadeLineLights\b/);

  const localLeaf = builder.functionRange(localWGSL, 'directLightLeaf').text;
  const solarLeaf = builder.functionRange(solarWGSL, 'directSolarLight').text;
  assert.match(solarLeaf, /shadeSolarInternal\([\s\S]*1\.0,\s*1\.0,\s*leaf\.color/);
  assert.match(solarLeaf, /if \(waterMode\) \{ color \*= waterAttenuation\(leaf\.waterPath\); \}/);
  assert.match(solarLeaf, /getSkyColor\(leaf\.rd\)/);
  assert.doesNotMatch(localLeaf, /waterAttenuation|getSkyColor/);
  assert.match(localLeaf, /WATER_SEC_SKY[\s\S]*return vec3f\(0\.0\)/);
  assert.match(localLeaf, /leaf\.hit\.t < 0\.0[\s\S]*return vec3f\(0\.0\)/);
  assert.match(localLeaf, /shadeLocalInternal\([\s\S]*1\.0,\s*1\.0\)/);

  assertMainGuards(localWGSL, 'directLightLeaf');
  assertMainGuards(solarWGSL, 'directSolarLight');
});

const invalid = [null, 0, 1, 'false', '', [], {}, NaN];
const options = { maxSpheres: 32 };
const heavyLineNames = [...ray.createRayLineLightShadingWGSL().matchAll(/\bfn\s+(\w+)\(/g)]
  .map((m) => m[1]).filter((name) => name !== 'shadeLineLights');

function digest(files) {
  return createHash('sha256').update(JSON.stringify(files)).digest('hex');
}

test('directLightingLineShadowLoop is QA-only, default-off, and strictly boolean', () => {
  const control = manifest.buildDirectTransportWGSL(ray, options);
  assert.equal(JSON.stringify(control), JSON.stringify(manifest.buildDirectTransportWGSL(ray, options)));
  assert.equal(JSON.stringify(control), JSON.stringify(
    manifest.buildDirectTransportWGSL(ray, { ...options, directLightingLineShadowLoop: false })));
  for (const value of invalid) {
    assert.throws(() => manifest.buildDirectTransportWGSL(ray, { ...options, directLightingLineShadowLoop: value }),
      /directLightingLineShadowLoop must be boolean/);
  }
});

test('directLightingLineShadowLoop patches only direct-lighting.wgsl and preserves manifest ABI', () => {
  const control = manifest.buildDirectTransportWGSL(ray, options);
  const candidate = manifest.buildDirectTransportWGSL(ray, { ...options, directLightingLineShadowLoop: true });
  assert.deepEqual(candidate.manifest, control.manifest);
  assert.deepEqual(abiCore(candidate.manifest), abiCore(control.manifest));
  const changed = Object.keys(control.files).filter((file) => control.files[file] !== candidate.files[file]);
  assert.deepEqual(changed, ['direct-lighting.wgsl']);
  const irradiance = builder.functionRange(candidate.files['direct-lighting.wgsl'], 'lineLightIrradiance').text;
  assert.match(irradiance, /let multiSample = u\.flags0\.z > 1\.5/);
  assert.doesNotMatch(irradiance, /let q0 = a \+ ba \* 0\.18/);
});

test('directLightingLineShadowLoop leaves glass and specular transports byte-identical', () => {
  for (const [name, build] of [['glass', manifest.buildGlassTransportWGSL], ['specular', manifest.buildSpecularTransportWGSL]]) {
    const control = build(ray, options);
    const overlay = build(ray, { ...options, directLightingLineShadowLoop: true });
    assert.equal(digest(control.files), digest(overlay.files), name);
  }
});

test('lineLighting:false does not gain line-shadow visibility when directLightingLineShadowLoop is true', () => {
  const reduced = manifest.buildDirectTransportWGSL(ray, { ...options, lineLighting: false });
  const overlay = manifest.buildDirectTransportWGSL(ray,
    { ...options, lineLighting: false, directLightingLineShadowLoop: true });
  assert.equal(JSON.stringify(reduced), JSON.stringify(overlay));
  const local = reduced.files['direct-lighting.wgsl'];
  assert.ok(local.includes(ray.createRayLineLightShadingWGSL(false).trim()));
  for (const name of heavyLineNames) assert.ok(!local.includes(`fn ${name}(`));
});

test('directLightingLineShadowLoop fails closed on unexpected lineLightIrradiance source', () => {
  const control = manifest.buildDirectTransportWGSL(ray, options);
  const mutated = control.files['direct-lighting.wgsl'].replace('let q0 = a + ba * 0.18', 'let q0 = a + ba * 0.19');
  assert.throws(() => manifest.applyDirectLightingLineShadowLoop(mutated),
    /requires canonical lineLightIrradiance visibility branch/);
  const looped = manifest.applyDirectLightingLineShadowLoop(control.files['direct-lighting.wgsl']);
  assert.throws(() => manifest.applyDirectLightingLineShadowLoop(looped), /already applied/);
});

const { manifest: specManifest, ray: specRay, builder: specBuilder } = await loadRayTransport('specular');

test('specularLightingLineShadowLoop is QA-only, default-off, and strictly boolean', () => {
  const control = specManifest.buildSpecularTransportWGSL(specRay, options);
  assert.equal(JSON.stringify(control), JSON.stringify(specManifest.buildSpecularTransportWGSL(specRay, options)));
  assert.equal(JSON.stringify(control), JSON.stringify(
    specManifest.buildSpecularTransportWGSL(specRay, { ...options, specularLightingLineShadowLoop: false })));
  for (const value of invalid) {
    assert.throws(() => specManifest.buildSpecularTransportWGSL(specRay, { ...options, specularLightingLineShadowLoop: value }),
      /specularLightingLineShadowLoop must be boolean/);
  }
});

test('specularLightingLineShadowLoop patches only specular-lighting.wgsl and preserves manifest ABI', () => {
  const control = specManifest.buildSpecularTransportWGSL(specRay, options);
  const candidate = specManifest.buildSpecularTransportWGSL(specRay, { ...options, specularLightingLineShadowLoop: true });
  assert.deepEqual(candidate.manifest, control.manifest);
  assert.deepEqual(abiCore(candidate.manifest), abiCore(control.manifest));
  const changed = Object.keys(control.files).filter((file) => control.files[file] !== candidate.files[file]);
  assert.deepEqual(changed, ['specular-lighting.wgsl']);
  const irradiance = specBuilder.functionRange(candidate.files['specular-lighting.wgsl'], 'lineLightIrradiance').text;
  assert.match(irradiance, /let multiSample = u\.flags0\.z > 1\.5/);
  assert.doesNotMatch(irradiance, /let q0 = a \+ ba \* 0\.18/);
});

test('specularLightingLineShadowLoop leaves direct and glass transports byte-identical', () => {
  for (const [name, build] of [['direct', manifest.buildDirectTransportWGSL], ['glass', manifest.buildGlassTransportWGSL]]) {
    const control = build(ray, options);
    const overlay = build(ray, { ...options, specularLightingLineShadowLoop: true });
    assert.equal(digest(control.files), digest(overlay.files), name);
  }
});

test('lineLighting:false does not gain line-shadow visibility when specularLightingLineShadowLoop is true', () => {
  const reduced = specManifest.buildSpecularTransportWGSL(specRay, { ...options, lineLighting: false });
  const overlay = specManifest.buildSpecularTransportWGSL(specRay,
    { ...options, lineLighting: false, specularLightingLineShadowLoop: true });
  assert.equal(JSON.stringify(reduced), JSON.stringify(overlay));
});

test('direct and specular line-shadow loops are independently scoped', () => {
  const control = digest(manifest.buildDirectTransportWGSL(ray, options).files);
  const specOnly = digest(manifest.buildDirectTransportWGSL(ray, { ...options, specularLightingLineShadowLoop: true }).files);
  assert.equal(control, specOnly);
  const directOnly = digest(specManifest.buildSpecularTransportWGSL(specRay, { ...options, directLightingLineShadowLoop: true }).files);
  assert.equal(digest(specManifest.buildSpecularTransportWGSL(specRay, options).files), directOnly);
  const bothDirect = manifest.buildDirectTransportWGSL(ray,
    { ...options, directLightingLineShadowLoop: true, specularLightingLineShadowLoop: true });
  const bothSpecular = specManifest.buildSpecularTransportWGSL(specRay,
    { ...options, directLightingLineShadowLoop: true, specularLightingLineShadowLoop: true });
  assert.deepEqual(['direct-lighting.wgsl'],
    Object.keys(bothDirect.files).filter((f) => bothDirect.files[f] !== manifest.buildDirectTransportWGSL(ray, options).files[f]));
  assert.deepEqual(['specular-lighting.wgsl'],
    Object.keys(bothSpecular.files).filter((f) => bothSpecular.files[f] !== specManifest.buildSpecularTransportWGSL(specRay, options).files[f]));
});

test('specularLightingLineShadowLoop fails closed on unexpected lineLightIrradiance source', () => {
  const control = specManifest.buildSpecularTransportWGSL(specRay, options);
  const mutated = control.files['specular-lighting.wgsl'].replace('let q0 = a + ba * 0.18', 'let q0 = a + ba * 0.19');
  assert.throws(() => manifest.applyDirectLightingLineShadowLoop(mutated),
    /requires canonical lineLightIrradiance visibility branch/);
  const looped = manifest.applyDirectLightingLineShadowLoop(control.files['specular-lighting.wgsl']);
  assert.throws(() => manifest.applyDirectLightingLineShadowLoop(looped), /already applied/);
});
