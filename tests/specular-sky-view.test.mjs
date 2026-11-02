import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createSpecularSkyViewSources } from '../shaders/webgpu/specular-sky-view.mjs';

const { ray, manifest, window: host } = await loadRayTransport('specular');
const { functionRange, selectStageModuleSource: selectModule } = host.EngineWgslModuleSelector;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, lineLighting: false,
  reliefSourceCapability: 'single-point-v3' };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const graphBefore = JSON.stringify(graph);
const producerBase = manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, pruneStageFunctions: false });
const solarSource = graph.files['specular-solar-lighting.wgsl'];
const options = { producerBase, solarSource, functionRange, selectModule };
const sources = createSpecularSkyViewSources(options);
const anchor = '  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);';
const range = (s, name) => functionRange(s, name).text;

test('actual single-v3 dry clear graph is opt-in, immutable and preserves stage boundaries', () => {
  assert.deepEqual(Object.keys(sources), ['producer', 'consumer']);
  assert.ok(Object.isFrozen(sources));
  assert.match(solarSource, /singlePointReliefSource:v3-parent1-no-camera/);
  assert.equal(JSON.stringify(graph), graphBefore);
  assert.deepEqual(manifest.buildSpecularTransportWGSL(ray, params), graph);
  assert.equal(Object.keys(graph.files).length, 5);
  const implementation = readFileSync(new URL('../shaders/webgpu/specular-sky-view.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(implementation, /\bimport\s|\bwindow\b|\bprocess\b/);
  assert.match(sources.producer, /@compute @workgroup_size\(8, 8\)\s*fn specularSkyViewMain/);
  assert.doesNotMatch(sources.producer, /fn atmosphereMain\b|fn specularMain\b/);
  assert.match(range(sources.producer, 'specularSkyViewMain'), /integrateAtmosphere\(rd, -1.0\)/);
  assert.match(sources.producer, /@group\(2\) @binding\(0\) var skyViewLutOutput: texture_storage_2d<rgba16float, write>/);
});

test('only one statement in getSkyColorInternal changes; all other canonical functions and bytes survive', () => {
  const before = functionRange(solarSource, 'getSkyColorInternal');
  const after = functionRange(sources.consumer, 'getSkyColorInternal');
  const replacement = after.text.slice(before.text.indexOf(anchor), after.text.indexOf('\n  let sunDisk =', before.text.indexOf(anchor)));
  assert.match(replacement, /^  var atmosphere: vec4f;/);
  assert.equal(after.text.replace(replacement, anchor), before.text);
  assert.ok(sources.consumer.endsWith(solarSource.slice(before.end)));
  assert.ok(sources.consumer.includes(solarSource.slice(0, before.start)));
  for (const match of solarSource.matchAll(/\bfn (\w+)\(/g)) {
    if (match[1] !== 'getSkyColorInternal') assert.equal(range(sources.consumer, match[1]), range(solarSource, match[1]), match[1]);
  }
  for (const name of ['integrateAtmosphereSegment', 'shadeSolarInternal', 'specularMain']) {
    assert.equal(range(sources.consumer, name), range(solarSource, name));
  }
  // Also exercise retained unbounded diffuse and surface helpers when reachable.
  const extra = ['getDiffuseSkyColor', 'atmosphereVolumeToSurface']
    .filter(n => !solarSource.includes(`fn ${n}(`)).map(n => range(ray.createRaySkyWGSL(), n)).join('\n');
  const extended = createSpecularSkyViewSources({ ...options, solarSource: solarSource + '\n' + extra }).consumer;
  for (const name of ['getDiffuseSkyColor', 'atmosphereVolumeToSurface'])
    assert.equal(range(extended, name), range(ray.createRaySkyWGSL(), name));
});

test('exact legacy horizon warp/pole mapping and texel-centre grid are retained', () => {
  // SHA256 of the exact LF-normalized function text in ROOT's legacy file.
  // No import/evaluation of that dirty checkout is needed to run this suite.
  const pins = {
    skyViewLutHorizonTheta: 'a85f92e70b15a7be39d795e684cf5ec9482b17353c2b0a2b0fe10b1eb428a922',
    skyViewLutUv: '2c8ab3470e5261018677f300d9e3d142b5637c194e6a698ac4db2f03bb9215a0',
    skyViewLutDirection: '92a7303603535e21f2d2eb51de94d1b322aaedd5e4ce6621956d5105e1138032',
  };
  for (const [name, pin] of Object.entries(pins)) {
    assert.equal(createHash('sha256').update(range(sources.consumer, name)).digest('hex'), pin);
    if (sources.producer.includes(`fn ${name}(`)) assert.equal(range(sources.producer, name), range(sources.consumer, name));
  }
  assert.match(sources.producer, /vec2f\(\(f32\(gid.x\) \+ 0.5\) \/ f32\(dims.x\), f32\(gid.y\) \/ max\(f32\(dims.y\) - 1.0, 1.0\)\)/);
  assert.match(sources.consumer, /vec2f\(uv.x, \(uv.y \* \(dims.y - 1.0\) \+ 0.5\) \/ dims.y\)/);
  assert.match(sources.consumer, /textureSampleLevel\(skyViewLutTexture, skyViewLutSampler, sampleUv, 0.0\)/);
  // 256x128 producer includes poles; periodic U uses texel centres.
  assert.equal((127 / (128 - 1) * (128 - 1) + 0.5) / 128, 127.5 / 128);
  assert.equal((0.5 / 256) * 256, 0.5);
});

test('consumer preserves scratch0/tile1 and adds texture2/sampler3/uniform4 with 32-byte demand ABI', () => {
  for (const declaration of solarSource.matchAll(/@group\(2\)[^;]+;/g)) assert.ok(sources.consumer.includes(declaration[0]));
  assert.match(sources.consumer, /@group\(2\) @binding\(2\) var skyViewLutTexture: texture_2d<f32>/);
  assert.match(sources.consumer, /@group\(2\) @binding\(3\) var skyViewLutSampler: sampler;/);
  assert.match(sources.consumer, /@group\(2\) @binding\(4\) var<uniform> skyDemand: SpecularSkyViewDemand;/);
  assert.match(sources.consumer, /eligible: u32, admitted: u32, generation: u32, completion: u32,\s*dispatch: vec4u/);
  const finalizer = readFileSync(new URL('../shaders/webgpu/specular-sky-demand.mjs', import.meta.url), 'utf8');
  assert.match(finalizer, /eligible: u32, admitted: u32, generation: u32, completion: u32,\s*x: u32, y: u32, z: u32, pad: u32/);
  assert.match(finalizer, /32u, admitted/);
  assert.match(finalizer, /16u, admitted/);
});

test('only validated admission samples; all denied, incomplete and zero-generation controls integrate', () => {
  const sky = range(sources.consumer, 'getSkyColorInternal');
  const condition = sky.match(/if \((skyDemand.admitted[^\n]+)\) \{/)[1];
  const admit = new Function('skyDemand', 'return ' + condition.replace(/\b(0x[\da-f]+|\d+)u\b/gi, '$1'));
  for (const admitted of [0, 1, 2, 0xffffffff]) for (const generation of [0, 1, 123]) {
    for (const completion of [0, 0x534b5930, 0x534b5931, 0xffffffff]) {
      assert.equal(admit({ admitted, generation, completion }), admitted === 1 && generation > 0 && completion === 0x534b5931);
    }
  }
  assert.match(sky, /atmosphere = sampleSkyViewLut\(rd\);\s*} else {\s*atmosphere = integrateAtmosphereSegment\(rd, bodyBlockRay, false\);/);
});

test('invalid inputs, collisions, missing markers/types and dishonest ranges reject closed', () => {
  for (const name of ['producerBase', 'solarSource', 'selectModule', 'functionRange']) {
    for (const value of [undefined, null, 0, {}, '']) assert.throws(() => createSpecularSkyViewSources({ ...options, [name]: value }));
  }
  assert.throws(() => createSpecularSkyViewSources());
  const bad = [
    { producerBase: producerBase + '\n@group(2) @binding(0) var collision: sampler;' },
    { producerBase: producerBase.replace('fn integrateAtmosphere(', 'fn removedAtmosphere(') },
    { producerBase: producerBase.replace('maxDist: f32) -> vec4f', 'maxDist: f32) -> vec3f') },
    { solarSource: solarSource + '\n@group(2) @binding(4) var collision: sampler;' },
    { solarSource: solarSource.replace('@binding(1)', '@binding(3)') },
    { solarSource: solarSource.replace('var<uniform> glassTile: GlassTileParams', 'var<uniform> glassTile: vec4u') },
    { solarSource: solarSource.replace('array<SpecularCompactPixel>', 'array<vec4f>') },
    { solarSource: solarSource + '\n@binding(4) @group(2) var collision: sampler;' },
    { solarSource: solarSource.replace('fn specularSolarLight(', 'fn notSolarLight(') },
    { solarSource: solarSource.replace('traceBody: bool) -> vec4f', 'traceBody: bool) -> vec3f') },
    { solarSource: solarSource.replace(anchor, '') },
    { solarSource: solarSource.replace(anchor, anchor + '\n' + anchor) },
    { solarSource: solarSource.replace('allowClouds: f32) -> vec3f', 'allowClouds: f32) -> vec4f') },
    { functionRange: () => ({ start: 0, end: 1, text: 'fake' }) },
    { selectModule: () => undefined },
  ];
  for (const token of ['skyDemand', 'skyViewLutTexture', 'sampleSkyViewLut', 'specularSkyViewMain', 'SpecularSkyViewDemand']) {
    bad.push({ solarSource: solarSource + '\n// ' + token }, { producerBase: producerBase + '\n// ' + token });
  }
  for (const change of bad) assert.throws(() => createSpecularSkyViewSources({ ...options, ...change }));
  assert.throws(() => createSpecularSkyViewSources({ ...options, solarSource: sources.consumer }));
  assert.throws(() => createSpecularSkyViewSources({ ...options, selectModule: () => { throw Error('closure failed'); } }), /closure failed/);
});

test('actual shared selector closes both sources and rejects unknown calls', () => {
  for (const [key, entry] of [['producer', 'specularSkyViewMain'], ['consumer', 'specularMain']]) {
    const selected = selectModule(sources[key], entry);
    assert.match(selected, new RegExp('fn ' + entry + '\\('));
    assert.throws(() => selectModule(sources[key].replace('acos(', 'unknownSkyCall('), entry), /unknownSkyCall/);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || [
  new URL('../native/target/debug/wgsl-validate.exe', import.meta.url),
  new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url),
].map(fileURLToPath).find(existsSync);
test('actual Naga validates both returned sources, not GPU or visual behavior', {
  skip: !validator ? 'WGSL validator unavailable' : false,
}, () => {
  for (const [key, input] of Object.entries(sources)) {
    const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, key + ': ' + result.stdout + result.stderr);
  }
});
