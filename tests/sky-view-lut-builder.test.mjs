import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');
const body = (source, name) => builder.functionRange(source, name).text;
const ANCHOR = '  let atmosphere = integrateAtmosphere(rd, -1.0);';
const RESOLVED_ANCHOR = '  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);';
const SAMPLE = '  let atmosphere = sampleSkyViewLut(rd);';

function directBase(extra = {}) {
  return manifest.buildRayPassWGSL(ray, 'direct', {
    maxSpheres: 32, worldGeometry: true, primaryWater: false,
    globalRelief: true, cloudTransport: false, pruneStageFunctions: false, ...extra,
  });
}

test('prototype factories leave default sky and ordinary pass emission unchanged', () => {
  const options = { maxSpheres: 1, worldGeometry: true, primaryWater: false, cloudTransport: false };
  const before = manifest.buildRayPassWGSL(ray, 'direct', options);
  const sky = ray.createRaySkyWGSL();
  ray.createSkyViewLutProducerWGSL(before);
  ray.createSkyViewLutConsumerWGSL(sky);
  assert.equal(ray.createRaySkyWGSL(), sky);
  assert.equal(manifest.buildRayPassWGSL(ray, 'direct', options), before);
  assert.doesNotMatch(before, /skyViewLut|@binding\(20\)|@binding\(21\)/);
});

test('producer closes over canonical integrateAtmosphere with storage texture and spherical mapping', () => {
  const base = directBase();
  const producer = ray.createSkyViewLutProducerWGSL(base);
  assert.match(producer, /@group\(2\) @binding\(0\) var skyViewLutOutput: texture_storage_2d<rgba16float, write>/);
  assert.match(producer, /@compute @workgroup_size\(8, 8\)\s*\nfn skyViewLutMain/);
  assert.match(producer, /fn integrateAtmosphere/);
  assert.match(producer, /integrateAtmosphere\(rd, -1\.0\)/);
  assert.match(producer, /fn skyViewLutDirection/);
  assert.match(producer, /fn skyViewLutHorizonTheta/);
  assert.match(producer, /textureStore\(skyViewLutOutput/);
  assert.doesNotMatch(producer, /fn getSkyColorInternal|fn directMain|@binding\(20\)|@binding\(19\)/);
  assert.throws(() => ray.createSkyViewLutProducerWGSL(producer), /collision/);
  assert.throws(() => ray.createSkyViewLutProducerWGSL(base + '\n@group ( 2 ) @binding(0) var<storage> occupied: f32;'), /collision/);
  assert.throws(() => ray.createSkyViewLutProducerWGSL(''), /Unstaged/);
  assert.throws(() => ray.createSkyViewLutProducerWGSL(base + '\nstruct SkyFrame { visibility: vec4f, cameraSolarTransmittance: vec4f, }'), /skyFrame/);
});

test('consumer substitutes exactly two unbounded atmosphere sites; sun/stars/clouds/ring stay full-res', () => {
  const original = ray.createRaySkyWGSL();
  const cached = ray.createSkyViewLutConsumerWGSL(original);
  assert.equal(original.split(ANCHOR).length - 1, 1);
  assert.equal(original.split(RESOLVED_ANCHOR).length - 1, 1);
  assert.equal((cached.split(SAMPLE).length - 1), 2);
  assert.equal((cached.split(ANCHOR).length - 1), 0);
  assert.equal((cached.split(RESOLVED_ANCHOR).length - 1), 0);
  assert.match(cached, /@binding\(20\) var skyViewLutTexture: texture_2d<f32>/);
  assert.match(cached, /@binding\(21\) var skyViewLutSampler: sampler/);
  assert.match(cached, /fn skyViewLutUv/);
  const before = body(original, 'getSkyColorInternal');
  const after = body(cached, 'getSkyColorInternal');
  assert.match(after, /getStarField|rawSunDisk|orbitalRingSkyGlow|integrateClouds/);
  assert.match(after, /sampleSkyViewLut\(rd\)/);
  assert.match(cached, /uv.y \* \(dims.y - 1\.0\) \+ 0\.5/);
  assert.match(cached, /textureSampleLevel\(skyViewLutTexture, skyViewLutSampler, sampleUv, 0\.0\)/);
  assert.doesNotMatch(after, /integrateAtmosphere\(rd, -1\.0\)/);
  assert.equal(after, before.replace(RESOLVED_ANCHOR, SAMPLE));
  assert.equal(body(cached, 'getDiffuseSkyColor'), body(original, 'getDiffuseSkyColor').replaceAll(ANCHOR, SAMPLE));
  assert.equal(body(cached, 'atmosphereVolumeToSurface'), body(original, 'atmosphereVolumeToSurface'));
  assert.match(body(cached, 'atmosphereVolumeToSurface'), /integrateAtmosphere\(rd, maxDist\)/);
  for (const name of ['getSkyColor', 'getPrimarySkyColor']) {
    assert.equal(body(cached, name), body(original, name));
  }
});

test('consumer accepts SkyFrame-cached sky; missing/duplicate anchors and collisions fail closed', () => {
  const skyFrame = ray.createSkyFrameConsumerWGSL();
  const combined = ray.createSkyViewLutConsumerWGSL(skyFrame);
  assert.equal((combined.split(SAMPLE).length - 1), 2);
  assert.match(combined, /@binding\(19\) var<uniform> skyFrameData/);
  assert.match(combined, /@binding\(20\) var skyViewLutTexture/);
  assert.throws(() => ray.createSkyViewLutConsumerWGSL(combined), /collision/);
  assert.throws(() => ray.createSkyViewLutConsumerWGSL(''), /Sky source/);
  assert.throws(() => ray.createSkyViewLutConsumerWGSL(ray.createRaySkyWGSL().replace(ANCHOR, '')), /policy changed/);
  assert.throws(() => ray.createSkyViewLutConsumerWGSL(ray.createRaySkyWGSL().replace(ANCHOR, ANCHOR + ANCHOR)), /policy changed/);
});

test('producer and consumer share identical mapping helper source', () => {
  const mapping = ray.createSkyViewLutMappingWGSL();
  const producer = ray.createSkyViewLutProducerWGSL(directBase());
  const consumer = ray.createSkyViewLutConsumerWGSL(ray.createRaySkyWGSL());
  assert.match(mapping, /cross\(up, vec3f\(0\.0, 1\.0, 0\.0\)\)/);
  assert.match(mapping, /cross\(up, vec3f\(1\.0, 0\.0, 0\.0\)\)/);
  assert.match(mapping, /fract\(azimuth \/ \(2\.0 \* 3\.141592653589793\) \+ 0\.5\)/);
  for (const name of ['skyViewLutHorizonTheta', 'skyViewLutDirection'])
    assert.equal(body(producer, name), body(mapping, name));
  assert.ok(consumer.includes(mapping.trim()));
});

test('optional Naga validation of actual producer and consumer direct modules', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  const validate = (name, source) => {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: source, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(result.status, 0, name + ': ' + (result.error || result.stderr));
  };
  const base = directBase({ lineLighting: false });
  validate('sky-view-lut-producer', ray.createSkyViewLutProducerWGSL(base));
  validate('sky-view-lut-consumer', base.replace(ray.createRaySkyWGSL(),
    ray.createSkyViewLutConsumerWGSL(ray.createRaySkyWGSL())));
  validate('sky-view-lut-consumer-skyframe', base.replace(ray.createRaySkyWGSL(),
    ray.createSkyViewLutConsumerWGSL(ray.createSkyFrameConsumerWGSL())));
});
