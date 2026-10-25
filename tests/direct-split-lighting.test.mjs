import test from 'node:test';
import assert from 'node:assert/strict';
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
