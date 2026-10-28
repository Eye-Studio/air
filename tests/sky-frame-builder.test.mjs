import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');
const body = (source, name) => builder.functionRange(source, name).text;

test('prototype factories do not admit a new binding or alter ordinary pass emission', () => {
  const options={maxSpheres:1,worldGeometry:true,primaryWater:false,cloudTransport:false};
  const before=manifest.buildRayPassWGSL(ray,'direct',options),sky=ray.createRaySkyWGSL();
  ray.createSkyFrameProducerWGSL(before);
  ray.createSkyFrameConsumerWGSL();
  assert.equal(ray.createRaySkyWGSL(),sky);
  assert.equal(manifest.buildRayPassWGSL(ray,'direct',options),before);
  assert.doesNotMatch(before,/\bSkyFrame\b|@binding\(19\)/);
});

test('SkyFrame is two vec4 values; producer derives exact camera math without view integration', () => {
  const base = manifest.buildRayPassWGSL(ray, 'direct', {
    maxSpheres: 32, worldGeometry: true, primaryWater: false,
    globalRelief: true, cloudTransport: false, pruneStageFunctions: false,
  });
  const producer = ray.createSkyFrameProducerWGSL(base);
  assert.match(producer, /visibility: vec4f,\s+cameraSolarTransmittance: vec4f/);
  assert.match(producer, /@compute @workgroup_size\(1\) fn skyFrameMain/);
  assert.match(producer, /@group\(2\) @binding\(0\) var<storage, read_write> skyFrameOutput/);
  assert.match(producer, /fn intersectGlobalReliefDistance/);
  assert.match(producer, /betaR \+ betaM \* 0\.35/);
  assert.match(producer, /if \(sunViewOd < 0\.0\)/);
  assert.doesNotMatch(producer, /fn integrateAtmosphere|fn getSkyColorInternal|fn directMain/);
  assert.doesNotMatch(producer, /@binding\(19\)/);
  assert.throws(() => ray.createSkyFrameProducerWGSL(producer), /collision/);
  assert.throws(() => ray.createSkyFrameProducerWGSL(base + '\n@group ( 2 ) @binding(0) var<storage> occupied: f32;'), /collision/);
  assert.throws(() => ray.createSkyFrameProducerWGSL(''), /Unstaged/);
});

test('consumer substitutes only invariant camera calculations, preserving every ray-dependent formula', () => {
  const original = ray.createRaySkyWGSL(), cached = ray.createSkyFrameConsumerWGSL();
  const before = body(original, 'getSkyColorInternal'), after = body(cached, 'getSkyColorInternal');
  assert.match(cached, /@binding\(19\) var<uniform> skyFrameData/);
  assert.match(after, /skyFrameData.visibility.x \* skyFrameData.visibility.y \* skyVisible/);
  assert.match(after, /skyFrameData.cameraSolarTransmittance.xyz/);
  const start = before.indexOf('  var sunViewTransmittance = vec3f(1.0);');
  const end = before.indexOf('  let sunViewLuma =');
  const expected = before.slice(0, start) + '  let sunViewTransmittance = skyFrameData.cameraSolarTransmittance.xyz;\n'
    + before.slice(end);
  assert.equal(after, expected.replace('sunVisibilityFromCamera(sunDir) * sunVisibilityFromScene(sunDir)',
    'skyFrameData.visibility.x * skyFrameData.visibility.y'));
  for (const name of ['getSkyColor', 'getPrimarySkyColor', 'getDiffuseSkyColor', 'atmosphereVolumeToSurface'])
    assert.equal(body(cached, name), body(original, name));
});

test('canonical math mutations reach producer; missing/duplicate anchors fail closed', () => {
  const original = ray.createRaySkyWGSL;
  const base = manifest.buildRayPassWGSL(ray, 'direct', { maxSpheres: 1, cloudTransport: false });
  try {
    ray.createRaySkyWGSL = () => original().replace('betaM * 0.35', 'betaM * 0.25');
    assert.match(ray.createSkyFrameProducerWGSL(base), /betaM \* 0\.25/);
    for (const marker of ['  let atmosphereThicknessForGlow =', '  var sunViewTransmittance = vec3f(1.0);', '  let sunViewLuma =']) {
      ray.createRaySkyWGSL = () => original().replace(marker, '');
      assert.throws(() => ray.createSkyFrameConsumerWGSL(), /policy changed/);
      ray.createRaySkyWGSL = () => original().replace(marker, marker + marker);
      assert.throws(() => ray.createSkyFrameProducerWGSL(base), /policy changed/);
    }
  } finally { ray.createRaySkyWGSL = original; }
});

test('producer selector accepts real atomicAdd counters but rejects unknown dependencies', () => {
  const original = ray.createRaySkyWGSL;
  const base = manifest.buildRayPassWGSL(ray, 'direct', { maxSpheres:1, cloudTransport:false });
  const counted = base.replace('fn sunVisibilityFromCamera(sunDir: vec3f) -> f32 {',
    'fn sunVisibilityFromCamera(sunDir: vec3f) -> f32 { atomicAdd(&counter[0], 1u);')
    + '\n@group(0) @binding(20) var<storage,read_write> counter: array<atomic<u32>>;';
  assert.notEqual(counted, base);
  assert.match(ray.createSkyFrameProducerWGSL(counted), /atomicAdd/);
  assert.throws(() => ray.createSkyFrameProducerWGSL(counted.replace('atomicAdd', 'inventedAtomicAdd')), /Unknown.*inventedAtomicAdd/);
  assert.equal(ray.createRaySkyWGSL, original);
});

test('shared manifest admits cached sky only for explicit supported profiles across all consumers', () => {
  const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
    globalRelief: true, cloudTransport: false };
  for (const id of ['direct', 'glass', 'specular', 'glossy', 'atmosphere', 'indirect']) {
    const original = manifest.buildRayPassWGSL(ray, id, params);
    assert.equal(manifest.buildRayPassWGSL(ray, id, { ...params, skyFrame: false }), original);
    const cached = manifest.buildRayPassWGSL(ray, id, { ...params, skyFrame: true, pruneStageFunctions: false });
    assert.match(cached, /@binding\(19\) var<uniform> skyFrameData/);
    assert.match(cached, /skyFrameData.visibility.x \* skyFrameData.visibility.y/);
  }
  for (const invalid of [{ skyFrame: 1 }, { skyFrame: true, primaryWater: true },
    { skyFrame: true, worldGeometry: false }, { skyFrame: true, cooperativeAtmosphere: true }]) {
    assert.throws(() => manifest.buildRayPassWGSL(ray, 'direct', { ...params, ...invalid }), /SkyFrame|skyFrame/);
  }
  for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
    const graph = manifest['build' + family + 'TransportWGSL'](ray, { ...params, skyFrame: true });
    assert.ok(Object.values(graph.files).some(source => /skyFrameData/.test(source)));
    assert.ok(Object.values(graph.files).every(source => !/sunVisibilityFromCamera\(sunDir\) \* sunVisibilityFromScene\(sunDir\)/.test(source)));
  }
});

test('actual shared cached production modules validate in native Naga, not GPU acceptance', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
    globalRelief: true, lineLighting: false, skyFrame: true };
  const validate = (name, source) => {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: source, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, name + ': ' + (result.error || result.stderr));
  };
  validate('producer', ray.createSkyFrameProducerWGSL(manifest.buildRayPassWGSL(ray, 'direct', {
    ...params, skyFrame: false, cloudTransport: false, pruneStageFunctions: false,
  })));
  let count = 1;
  for (const cloudTransport of [false, true]) {
    for (const family of ['Direct', 'Glass', 'Specular', 'Glossy']) {
      const graph = manifest['build' + family + 'TransportWGSL'](ray, { ...params, cloudTransport });
      for (const [name, source] of Object.entries(graph.files)) { validate(name, source); count++; }
    }
    for (const id of ['trace', 'resolve', 'indirect', 'atmosphere', 'output', 'outputDof']) {
      validate(id, manifest.buildRayPassWGSL(ray, id, { ...params, cloudTransport })); count++;
    }
  }
  assert.equal(count, 55);
});
