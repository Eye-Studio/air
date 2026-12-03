import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const root = resolve(import.meta.dirname, '..');
const { ray, manifest } = await loadRayTransport('direct');
const clearParams = {
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  lineLighting: false,
  globalRelief: true,
  cloudTransport: false,
};
const cloudFootprintParams = {
  ...clearParams,
  cloudTransport: true,
  proPrimarySkyMiss: true,
};
const cloudFootprintControlParams = {
  ...cloudFootprintParams,
  cloudTransport: false,
};
const primarySkyDeferredParams = {
  ...clearParams,
  primarySkyDeferred: true,
};
const primarySkyDeferredNoReliefParams = {
  ...primarySkyDeferredParams,
  globalRelief: false,
};
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
const contracts = context.window.EngineWebGPUProPipelines.getProResourceContracts();
function buildPasses(params) {
  const direct = manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
  const atmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
  return [
    {
      id: 'directPrepare',
      layout: 'shade',
      entryPoint: 'directMain',
      continuation: true,
      code: direct,
    },
    {
      id: 'atmosphere',
      layout: 'atmosphere',
      entryPoint: 'atmosphereMain',
      continuation: false,
      code: atmosphere,
    },
  ];
}
await mkdir(resolve(root, 'dist/tests'), { recursive: true });
await copyFile(
  resolve(root, 'tests/production-compile-gpu.html'),
  resolve(root, 'dist/tests/production-compile-gpu.html'),
);
const clearDirect = manifest.buildDirectTransportWGSL(ray, clearParams).files['direct-prepare.wgsl'];
const footprint = manifest.buildDirectTransportWGSL(ray, cloudFootprintParams).files['direct-prepare.wgsl'];
const controlDirect = manifest.buildDirectTransportWGSL(ray, cloudFootprintControlParams).files['direct-prepare.wgsl'];
if (!/cloudPrimaryRadialPixelCoverage/.test(footprint) || !/getPrimarySkyColorFromProMiss/.test(footprint)) {
  throw new Error('cloud-footprint fixture missing expected cloud footprint or primary-sky MISS symbols');
}
if (!/getPrimarySkyColorFromProMiss/.test(controlDirect)) {
  throw new Error('cloud-footprint-control fixture missing explicit primary-sky MISS helper');
}
if (/cloudPrimaryRadialPixelCoverage/.test(controlDirect) || /fn cloudFbm/.test(controlDirect)) {
  throw new Error('cloud-footprint-control must not retain enabled cloud transport graph');
}
if (controlDirect === clearDirect) {
  throw new Error('cloud-footprint-control silently reused unmatched clear-clouds direct source');
}
const deferredDirect = manifest.buildDirectTransportWGSL(ray, primarySkyDeferredParams).files['direct-prepare.wgsl'];
const deferredAtmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', primarySkyDeferredParams);
const deferredGraph = manifest.buildDirectTransportWGSL(ray, primarySkyDeferredParams);
if (deferredGraph.manifest.primarySkyDeferred !== true) {
  throw new Error('primary-sky-deferred fixture missing manifest primarySkyDeferred admission');
}
if (!/if \(hit\.t < 0\.0\) \{ color = vec3f\(0\.0\);/.test(deferredDirect)) {
  throw new Error('primary-sky-deferred direct prepare must seed zero primary MISS without inline sky');
}
if (/getPrimarySkyColorFromProMiss/.test(deferredDirect) || /proPrimarySkyMiss/.test(deferredDirect)) {
  throw new Error('primary-sky-deferred must not retain Pro primary-sky MISS helper in direct prepare');
}
if (!/quantizeToF16\(getPrimarySkyColor\(rd\)\)/.test(deferredAtmosphere)) {
  throw new Error('primary-sky-deferred atmosphere missing terminal primary sky reconstruction');
}
if (deferredDirect === clearDirect) {
  throw new Error('primary-sky-deferred silently reused clear-clouds direct source');
}
if (/cloudPrimaryRadialPixelCoverage/.test(deferredDirect) || /fn cloudFbm/.test(deferredDirect)) {
  throw new Error('primary-sky-deferred must retain matched clear cloudTransport=false direct graph');
}
const deferredDirectNoRelief = manifest.buildDirectTransportWGSL(ray, primarySkyDeferredNoReliefParams).files['direct-prepare.wgsl'];
const deferredAtmosphereNoRelief = manifest.buildRayPassWGSL(ray, 'atmosphere', primarySkyDeferredNoReliefParams);
if (!/if \(hit\.t < 0\.0\) \{ color = vec3f\(0\.0\);/.test(deferredDirectNoRelief)) {
  throw new Error('primary-sky-deferred-no-relief direct prepare must keep deferred MISS seed');
}
if (/fn intersectGlobalReliefDistance/.test(deferredDirectNoRelief)) {
  throw new Error('primary-sky-deferred-no-relief direct prepare must not retain relief marcher');
}
if (/fn intersectGlobalReliefDistance/.test(deferredAtmosphereNoRelief)) {
  throw new Error('primary-sky-deferred-no-relief atmosphere must drop global relief marcher');
}
if (!/fn opticalDepthToSun/.test(deferredAtmosphereNoRelief) || !/fn integrateAtmosphereSegment/.test(deferredAtmosphereNoRelief)) {
  throw new Error('primary-sky-deferred-no-relief atmosphere must retain terrain-aware solar quadrature');
}
if (!/intersectGravityBody\(/.test(deferredAtmosphereNoRelief)) {
  throw new Error('primary-sky-deferred-no-relief atmosphere must retain gravity-body solar queries');
}
if (!/quantizeToF16\(getPrimarySkyColor\(rd\)\)/.test(deferredAtmosphereNoRelief)) {
  throw new Error('primary-sky-deferred-no-relief atmosphere missing terminal primary sky reconstruction');
}
if (deferredAtmosphereNoRelief.length >= deferredAtmosphere.length) {
  throw new Error('primary-sky-deferred-no-relief atmosphere must shrink versus relief-on deferred closure');
}
const staged = [
  ['clear-clouds-production.json', clearParams],
  ['cloud-footprint-production.json', cloudFootprintParams],
  ['cloud-footprint-control-production.json', cloudFootprintControlParams],
  ['primary-sky-deferred-production.json', primarySkyDeferredParams],
  ['primary-sky-deferred-no-relief-production.json', primarySkyDeferredNoReliefParams],
];
for (const [name, params] of staged) {
  await writeFile(
    resolve(root, 'dist/tests', name),
    JSON.stringify({ params, contracts, passes: buildPasses(params) }),
  );
}
console.log(
  JSON.stringify({
    staged: true,
    profiles: ['clear-clouds', 'cloud-footprint', 'cloud-footprint-control', 'primary-sky-deferred', 'primary-sky-deferred-no-relief'],
    bytes: {
      clearDirect: clearDirect.length,
      footprintDirect: footprint.length,
      controlDirect: controlDirect.length,
      deferredDirect: deferredDirect.length,
      deferredAtmosphere: deferredAtmosphere.length,
      deferredAtmosphereNoRelief: deferredAtmosphereNoRelief.length,
    },
    sha256: {
      clearDirect: createHash('sha256').update(clearDirect).digest('hex'),
      controlDirect: createHash('sha256').update(controlDirect).digest('hex'),
      deferredDirect: createHash('sha256').update(deferredDirect).digest('hex'),
      deferredAtmosphere: createHash('sha256').update(deferredAtmosphere).digest('hex'),
      deferredAtmosphereNoRelief: createHash('sha256').update(deferredAtmosphereNoRelief).digest('hex'),
    },
    callgraph: {
      clearDirectPrimaryMiss: 'getPrimarySkyColor(rd)',
      deferredDirectPrimaryMiss: 'vec3f(0.0)',
      deferredAtmospherePrimary: 'quantizeToF16(getPrimarySkyColor(rd))',
      terrainAwareSolarQueries: ['opticalDepthToSun', 'integrateAtmosphereSegment', 'intersectGravityBody'],
      reliefCompileIsolation: 'globalRelief:false drops intersectGlobalReliefDistance only',
      feasibleProducerConsumer: 'skyQueries.x=bodyBlockRay, skyQueries.y=sunViewOd via getPrimarySkyColorResolved (cooperative OFF)',
    },
    defaultsChanged: false,
  }),
);