import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildAerialLookupDiagnostic, instrumentAerialVolumeResolve } from '../shaders/webgpu/aerial-volume-diagnostic.mjs';
import { buildAerialVolumeDemand } from '../shaders/webgpu/aerial-volume-demand.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { window, ray, manifest } = await loadRayTransport('direct');
const config = { tilePixels: 16, depthSegments: 32, farDistance: 1e6, depthScale: 1 };
const source = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(ray), 'atmosphere', {
  maxSpheres: 32, worldGeometry: true, primaryWater: false, primarySkyDeferred: false, pruneStageFunctions: false,
  globalRelief: true, cloudTransport: false, lineLighting: true,
});
const graph = buildAerialLookupDiagnostic(window, source, config, { dryFixture: true });
const base = buildAerialVolumeDemand(window, source, config);
const inplace = instrumentAerialVolumeResolve(window, base.resolve);

test('diagnostic preserves original lookup after removing only reason instrumentation', () => {
  let restored = graph.lookup.replace(/AerialVolumeLookup\(identity, false, [126]u\)/g, 'AerialVolumeLookup(identity, false)');
  restored = restored.replace(`    if (!(record.a >= 1.0 && record.a <= 4097.0)) { return AerialVolumeLookup(identity, false, 3u); }
    if (transfer.w != aerialVolumeDepth(nodeCoord.z)) { return AerialVolumeLookup(identity, false, 4u); }
    if (!aerialVolumeFinite(record.rgb, transfer.rgb)) { return AerialVolumeLookup(identity, false, 5u); }`,
  `    if (!(record.a >= 1.0 && record.a <= 4097.0) || transfer.w != aerialVolumeDepth(nodeCoord.z)
        || !aerialVolumeFinite(record.rgb, transfer.rgb)) {
      return AerialVolumeLookup(identity, false);
    }`);
  restored = restored.replace(`  let valid = aerialVolumeFinite(scatter, transmission);
  return AerialVolumeLookup(AtmosphereTransport(scatter, transmission), valid, select(7u, 0u, valid));`,
  '  return AerialVolumeLookup(AtmosphereTransport(scatter, transmission), aerialVolumeFinite(scatter, transmission));');
  assert.equal(restored, graph.originalLookup);
  assert.equal(new Set(graph.reasons).size, 9);
  assert.throws(() => buildAerialLookupDiagnostic(window, source, config), /disabled water/);
});

test('diagnostic closure has no Sun integration, canonical fallback or additional storage buffer', () => {
  assert.doesNotMatch(graph.code, /fn (?:opticalDepthToSun|integrateAtmosphereSegment|integrateAtmosphereToResolvedSurface)\(/);
  const masked = window.EngineWgslModuleSelector.maskStageComments(graph.code);
  const bodies = masked.replace(/@group\([^;]+;/g, '');
  const bindings = [...masked.matchAll(/@group\(1\)\s*@binding\((\d+)\)\s*var\s+(\w+)[^;]*;/g)]
    .filter(([, , name]) => new RegExp(`\\b${name}\\b`).test(bodies)).map(m => Number(m[1]));
  assert.deepEqual(bindings.sort((a, b) => a - b), [0, 2, 5, 10]);
});

test('actual Naga validates generated diagnostic WGSL', t => {
  const validator = process.env.AIR_WGSL_VALIDATOR ?? fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
  if (!existsSync(validator)) { t.skip('WGSL validator missing'); return; }
  for(const code of [graph.code,inplace.code]){
    const result = spawnSync(validator, [], { input: code, encoding: 'utf8', timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

test('in-place observation keeps original color, fallback and medium eligibility', () => {
  const selector=window.EngineWgslModuleSelector;
  const original=selector.functionRange(base.resolve,'atmosphereMain').text;
  let observed=selector.functionRange(inplace.code,'atmosphereMain').text;
  observed=observed.replace('  var lookupReason = 8u;\n','')
    .replace('\n    lookupReason = lookup.reason;','')
    .replace('\n  textureStore(aerialReasons, pixel, vec4f(f32(lookupReason), 0.0, 0.0, 1.0));','');
  assert.equal(observed,original);
  assert.match(inplace.code,/@binding\(11\) var aerialReasons: texture_storage_2d<rgba16float, write>/);
  assert.match(inplace.code,/fn integrateAtmosphereToResolvedSurface\(/);
});
