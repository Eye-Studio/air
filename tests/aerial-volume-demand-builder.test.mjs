import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildAerialVolume } from '../shaders/webgpu/aerial-volume.mjs';
import { buildAerialVolumeDemand } from '../shaders/webgpu/aerial-volume-demand.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { window, ray, manifest } = await loadRayTransport('direct');
const selector = window.EngineWgslModuleSelector;
const config = { tilePixels: 16, depthSegments: 32, farDistance: 1e6, depthScale: 1 };
const provider = manifest.createRuntimeRaySourceProvider(ray);
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, primarySkyDeferred: false,
  pruneStageFunctions: false, lineLighting: true };
const source = manifest.buildRayPassWGSL(provider, 'atmosphere', params);
const original = buildAerialVolume(window, source, config), graph = buildAerialVolumeDemand(window, source, config);
const fn = (text, name) => selector.functionRange(text, name).text;

test('demand changes scheduling only; resolve and all integration bodies are unchanged', () => {
  assert.equal(graph.resolve, original.resolve);
  for (const name of ['aerialVolumeIntegrate', 'integrateAtmosphereSegment', 'opticalDepthToSun'])
    assert.equal(fn(graph.producer, name), fn(original.producer, name));
  const entry = fn(graph.producer, 'aerialVolumeMain');
  assert.ok(entry.indexOf('textureStore(aerialField, coord, vec4f(0.0))') < entry.indexOf('required == 0u'));
  assert.ok(entry.indexOf('required == 0u') < entry.indexOf('if (gid.z == 0u)'));
  assert.match(fn(graph.demand, 'aerialDemandMain'), /lowNode \* extent \/ denominator/);
  assert.match(graph.demand, /view > vec2u\(65536u\)/);
  assert.match(graph.demand, /AERIAL_DEMAND_SUPPORTED: bool = true/);
  assert.match(buildAerialVolumeDemand(window, source, { ...config, depthSegments: 8 }).demand,
    /AERIAL_DEMAND_SUPPORTED: bool = false/);
});

test('reachable binding contracts are two textures per preparation pass, no extra SSBO', () => {
  for (const [kind, entry, bindings] of [['demand', 'aerialDemandMain', [0, 11]], ['producer', 'aerialVolumeMain', [10, 11]]]) {
    const pruned = selector.maskStageComments(selector.selectStageModuleSource(graph[kind], entry));
    const bodies = pruned.replace(/@group\([^;]+;/g, '');
    const actual = [...pruned.matchAll(/@group\(1\)\s*@binding\((\d+)\)\s*var\s+(\w+)[^;]*;/g)]
      .filter(([, , name]) => new RegExp(`\\b${name}\\b`).test(bodies)).map(m => Number(m[1]));
    assert.deepEqual(actual.sort((a, b) => a - b), bindings);
    assert.doesNotMatch(bodies, /var<storage/);
    assert.doesNotMatch(graph[kind], /@compute\s*@workgroup_size\([^)]*\)\s*(?:struct|const|@group)/);
  }
});

test('all full/pruned demand/producer/resolve RGB variants pass actual Naga validation', t => {
  const validator = process.env.AIR_WGSL_VALIDATOR ?? fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
  if (!existsSync(validator)) { t.skip('WGSL validator unavailable'); return; }
  for (const globalRelief of [false, true]) for (const cloudTransport of [false, true]) {
    const input = manifest.buildRayPassWGSL(provider, 'atmosphere', { ...params, globalRelief, cloudTransport });
    const built = buildAerialVolumeDemand(window, input, config);
    for (const [kind, entry] of [['demand', 'aerialDemandMain'], ['producer', 'aerialVolumeMain'], ['resolve', 'atmosphereMain']])
      for (const code of [built[kind], selector.selectStageModuleSource(built[kind], entry)]) {
        const result = spawnSync(validator, [], { input: code, encoding: 'utf8', timeout: 30000 });
        assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
      }
  }
});
