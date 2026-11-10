import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createReliefPreparationLease } from '../rhi/relief-preparation-lease.mjs';

test('active and prepared RHI banks share one runtime provider and preserve source options', async () => {
  const actual = await loadRayTransport('glass');
  const providers = [], requests = [], compiled = [];
  const starsOptions = Object.freeze({ stellarRadiometry: false, customStars: 7 });
  const skyOptions = Object.freeze({ stellarRadiometry: false, worldGeometry: false,
    orbitalGeometry: false, primaryWater: false, cloudTransport: false });
  const untouched = () => 'unchanged';
  const rawRay = Object.freeze({
    createRayStarsWGSL: options => ({ ...options }),
    createRaySkyWGSL: options => '//'+JSON.stringify(options)+'\nfn mockSky() {}',
    createRayAtmosphereWGSL: () => 'fn mockAtmosphere() {}',
    untouched,
  });
  function source(ray, id, params) {
    assert.equal(ray, providers[0]);
    assert.notEqual(ray, rawRay);
    assert.equal(ray.stellarSourceRevision, 'radiometric-v2');
    assert.equal(ray.untouched, untouched);
    assert.equal(ray.untouched(), 'unchanged');
    assert.deepEqual(ray.createRayStarsWGSL(starsOptions), { ...starsOptions, stellarRadiometry: true });
    assert.deepEqual(JSON.parse(ray.createRaySkyWGSL(skyOptions).split('\n')[0].slice(2)), { ...skyOptions, stellarRadiometry: true });
    assert.equal(ray.atmosphereTransmissionRevision,'rgb-v1');
    requests.push({ id, ...params });
    return `${params.reliefSourceCapability}/${params.cloudTransport}:${id}`;
  }
  const stages = {
    direct: actual.manifest.DIRECT_TRANSPORT_STAGES,
    glass: actual.manifest.getGlassTransportStages({ primaryWater: false }),
    specular: actual.manifest.getSpecularTransportStages({ primaryWater: false }),
    glossy: actual.manifest.GLOSSY_TRANSPORT_STAGES,
  };
  const manifest = { ...actual.manifest,
    createRuntimeRaySourceProvider(raw) {
      assert.equal(raw, rawRay);
      const provider = actual.manifest.createRuntimeRaySourceProvider(raw);
      providers.push(provider);
      return provider;
    },
    buildRayPassWGSL: source,
    ...Object.fromEntries(Object.entries(stages).map(([name, catalog]) => [
      `build${name[0].toUpperCase() + name.slice(1)}TransportWGSL`,
      (ray, params) => ({ manifest: { bytesPerPixel: 16 },
        files: Object.fromEntries(catalog.map(stage => [stage.file, source(ray, stage.id, params)])) }),
    ])),
  };
  const window = { EngineRayPassManifest: manifest, EngineShaderChunks: { webgpuRay: rawRay },
    EngineReflectionDemand: { foldColorPasses: ids => ids },
    EngineReliefPreparationLease: { create: createReliefPreparationLease } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'),
    { window, GPUShaderStage: { COMPUTE: 4 }, console: { info() {} }, performance });
  const device = { createBindGroupLayout: x => x, createPipelineLayout: x => x };
  const api = await window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 32, worldGeometry: true, orbitalGeometry: false, primaryWater: false,
    primaryTransmission: true, globalRelief: true, cloudTransport: false,
    reliefSourceCapability: 'overview-v1', sceneBuffers: {}, sceneTextures: {},
    pipelineCache: { async getCompute(_device, descriptor) {
      compiled.push(descriptor.code); return { code: descriptor.code };
    } },
  });
  try {
    assert.match(api.pipelines.trace.code, /^overview-v1\/false:/);
    await api.compileReflectionPasses({ skipGlossy: false, skipIndirect: false });
    await api.ensureOutputDof();
    api.setCloudTransportDemand(true);
    const transaction = await api.prepareReliefSourceCapability('full');
    transaction.commit(); transaction.dispose();
    assert.equal(providers.length, 1, 'wrap once per host, not once per pass or bank');
    assert.equal(api.reliefSourceCapability, 'full');
    assert.equal(api.cloudTransport, true);
    for (const id of ['trace', 'glass', 'specular', 'glossy', 'indirect', 'outputDof'])
      assert.match(api.pipelines[id].code, /^full\/true:/, id);
    assert.ok(requests.some(p => p.reliefSourceCapability === 'overview-v1' && !p.cloudTransport));
    assert.ok(requests.some(p => p.reliefSourceCapability === 'full' && p.cloudTransport));
    assert.ok(compiled.length > 0);
    assert.equal(rawRay.createRayStarsWGSL(starsOptions).stellarRadiometry, false);
    assert.equal(JSON.parse(rawRay.createRaySkyWGSL(skyOptions).split('\n')[0].slice(2)).stellarRadiometry, false);
    assert.equal(rawRay.stellarSourceRevision, undefined);
    assert.equal(starsOptions.stellarRadiometry, false);
    assert.equal(skyOptions.stellarRadiometry, false);
  } finally { await api.stopCompilation(); }
});
