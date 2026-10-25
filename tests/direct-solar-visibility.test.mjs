import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result, manifest, ray, lightingBuilder } = await loadRayTransport('direct');
const clone = value => JSON.parse(JSON.stringify(value));
const files = ['direct-prepare.wgsl', 'direct-lighting.wgsl', 'direct-solar-visibility.wgsl',
  'direct-solar-lighting.wgsl', 'direct-compose.wgsl'];
const production = () => manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32 });
const fn = (source, name) => builder.functionRange(source, name).text;

test('raw Direct ABI uses padding for visibility without moving existing fields', () => {
  assert.equal(Object.keys(result.files).length, 3);
  assert.equal(result.manifest.bytesPerPixel, 816);
  const leaf = result.manifest.layouts.DirectContinuationLeaf;
  assert.equal(leaf.stride, 160);
  const expected = { ro: 0, rd: 16, hit: 32, inWater: 128, waterPath: 132,
    status: 136, solarVisibility: 140, color: 144, weight: 156 };
  assert.deepEqual(Object.fromEntries(leaf.members.map(m => [m.name, m.offset])), expected);
  assert.equal(leaf.members.find(m => m.name === 'solarVisibility')?.type, 'f32');
});

test('explicit visibility split preserves input, ABI and legacy four-stage split', () => {
  const localSolar = lightingBuilder.splitLightingStage(builder.createTiledDirectTransport(result), 'direct');
  assert.equal(Object.keys(localSolar.files).length, 4);
  const before = JSON.stringify(localSolar);
  assert.equal(typeof lightingBuilder.splitSolarVisibility, 'function');
  const split = lightingBuilder.splitSolarVisibility(localSolar, 'direct');
  assert.equal(JSON.stringify(localSolar), before);
  assert.deepEqual(Object.keys(split.files), files);
  assert.deepEqual(Array.from(split.manifest.stages), files);
  for (const key of ['layouts', 'bytesPerPixel', 'sourceABI', 'entryPoint', 'workgroupSize']) {
    assert.deepEqual(split.manifest[key], localSolar.manifest[key], key);
  }
});

test('production Direct plan inserts visibility immediately before solar color at depth one', () => {
  const graph = production();
  assert.deepEqual(Object.keys(graph.files), files);
  assert.deepEqual(Array.from(graph.manifest.stages), files);
  assert.deepEqual(Array.from(graph.manifest.stageOrder),
    ['prepare', 'lighting', 'solarVisibility', 'solarLighting', 'compose']);
  assert.equal(graph.manifest.binding.solarVisibility, 'read_write');
  assert.deepEqual(Array.from(manifest.DIRECT_TRANSPORT_STAGES, s => s.file), files);
  assert.deepEqual(Array.from(manifest.DIRECT_TRANSPORT_STAGES, s => s.id),
    ['directPrepare', 'directLighting', 'directSolarVisibility', 'directSolarLighting', 'directCompose']);
  for (const stage of manifest.DIRECT_TRANSPORT_STAGES) assert.equal(stage.workgroupsZ ?? 1, 1);
  assert.equal(manifest.DIRECT_TRANSPORT_STAGES[2].readonly, false);
  assert.equal(graph.manifest.bytesPerPixel, 816);
  assert.deepEqual(clone(graph.manifest.layouts), clone(result.manifest.layouts));
});

test('visibility entry keeps capacity/mode/count guards and writes only solarVisibility', () => {
  const source = production().files[files[2]];
  const main = fn(source, 'directMain');
  assert.match(main, /recordIndex >= arrayLength\(&directStageRecords\)/);
  assert.match(main, /base\.modeSky > 0\.5 \|\|[\s\S]*base\.modeRing > 0\.5/);
  assert.match(main, /select\(1u, u32\([\s\S]*\.rayCount\) \* 2u, waterMode\)/);
  assert.match(main, /leafIndex < leafCount/);
  assert.match(main, /\.solarVisibility = directSolarVisibilityLight\(leaf, waterMode\)/);
  assert.ok(main.indexOf('arrayLength') < main.indexOf('base.modeSky'));
  assert.ok(main.indexOf('base.modeSky') < main.indexOf('let leaf ='));
  assert.ok(main.indexOf('leafIndex < leafCount') < main.indexOf('let leaf ='));
  assert.deepEqual([...main.matchAll(/directStageRecords\[[^;\n]+?\.([A-Za-z]+)\s*=/g)]
    .map(m => m[1]), ['solarVisibility']);
  const leaf = fn(source, 'directSolarVisibilityLight');
  assert.match(leaf, /WATER_SEC_SKY/);
  assert.match(leaf, /WATER_SEC_OPAQUE/);
  assert.match(leaf, /leaf\.hit\.t < 0\.0/);
  assert.match(leaf, /shadeSolarVisibility\(leaf\.ro, leaf\.rd, leaf\.hit, 1\.0\)/);
});

test('visibility retains original solar predicate without cloud or local-light dependencies', () => {
  const source = production().files[files[2]];
  const shade = fn(source, 'shadeSolarVisibility');
  assert.match(shade, /hit\.emission > 0\.001/);
  assert.match(shade, /u\.atmosphereParams\.x > 0\.5 && u\.sunDirIntensity\.w > 0\.001/);
  assert.match(shade, /softSunDiffuse\(dot\(hit\.normal, sunDir\)\)/);
  assert.match(shade, /sunDiff > 0\.0001/);
  assert.match(shade, /allowMainShadows > 0\.5/);
  assert.match(shade, /directionalShadow\(pos, hit\.normal, sunDir, hit\.isGravityBody\)/);
  assert.doesNotMatch(source, /\bcloudOpticalDepth\b|\bheadlampShadow\b/);
});

test('pruned solar color consumes prior and visibility, not terrain visibility traversal', () => {
  const source = production().files[files[3]];
  assert.doesNotMatch(source, /\bdirectionalShadow\b|\bintersectTerrain\b/);
  const leaf = fn(source, 'directSolarLight');
  assert.match(leaf, /shadeSolarInternal\([^;]*leaf\.color[^;]*leaf\.solarVisibility/);
  const shade = fn(source, 'shadeSolarInternal');
  assert.match(shade, /prior: vec3f,\s*\w+: f32/);
  assert.match(shade, /var outCol = prior/);
});

test('visibility split rejects schema drift, repeated splitting and shader boundary changes', () => {
  const graph=lightingBuilder.splitLightingStage(result,'direct');
  for(const kind of [null,undefined,'glass','specular',false])assert.throws(()=>lightingBuilder.splitSolarVisibility(graph,kind));
  assert.throws(()=>lightingBuilder.splitSolarVisibility(result,'direct'));
  const bad=clone(graph);
  bad.manifest.layouts.DirectContinuationLeaf.members.find(f=>f.name==='solarVisibility').offset=136;
  assert.throws(()=>lightingBuilder.splitSolarVisibility(bad,'direct'),/ABI/);
  assert.throws(()=>lightingBuilder.splitSolarVisibility(lightingBuilder.splitSolarVisibility(graph,'direct'),'direct'));
  const file='direct-solar-lighting.wgsl';
  const original=fn(graph.files[file],'shadeSolarInternal');
  for(const text of ['  let sunDir = normalize(u.sunDirIntensity.xyz);',
    'sunShadow = directionalShadow(pos, hit.normal, sunDir, hit.isGravityBody);']){
    const mutation=clone(graph);assert.ok(original.includes(text));
    mutation.files[file]=mutation.files[file].replace(original,original.replace(text,''));
    assert.throws(()=>lightingBuilder.splitSolarVisibility(mutation,'direct'));
  }
});
