import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildAerialVolume } from '../shaders/webgpu/aerial-volume.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { window, ray, manifest } = await loadRayTransport('direct');
const selector = window.EngineWgslModuleSelector;
const options = { tilePixels: 16, depthSegments: 32, farDistance: 1e6, depthScale: 1 };
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  primarySkyDeferred: false, pruneStageFunctions: false, lineLighting: true };
const provider = manifest.createRuntimeRaySourceProvider(ray);
const source = manifest.buildRayPassWGSL(provider, 'atmosphere', params);
const output = buildAerialVolume(window, source, options);
const fn = (text, name) => selector.functionRange(text, name).text;

test('OFF volume requires authenticated RGB source and explicit finite configuration', () => {
  assert.deepEqual(output.volumeConfig, options);
  assert.ok(Object.isFrozen(output.volumeConfig));
  assert.throws(() => buildAerialVolume(window, source + '\n// changed', options));
  assert.throws(() => buildAerialVolume(window, manifest.buildRayPassWGSL(ray, 'atmosphere', params), options), /RGB/);
  for (const value of [undefined, {}, { ...options, depthSegments: 0 }, { ...options, farDistance: NaN }])
    assert.throws(() => buildAerialVolume(window, source, value));
});

test('canonical transport and compositor bodies remain unchanged', () => {
  for (const name of ['integrateAtmosphereSegment', 'integrateAtmosphereToResolvedSurface', 'opticalDepthToSun']) {
    assert.equal(fn(output.producer, name), fn(source, name));
    assert.equal(fn(output.resolve, name), fn(source, name));
  }
  let instrumented = fn(output.producer, 'aerialVolumeIntegrate')
    .replace('fn aerialVolumeIntegrate(', 'fn integrateAtmosphereSegment(')
    .replace('-> AerialVolumeSample', '-> AtmosphereTransport')
    .replaceAll('return AerialVolumeSample(vec3f(0.0), vec3f(1.0), 0u);',
      'return AtmosphereTransport(vec3f(0.0), vec3f(1.0));')
    .replace('  var visibilityMask = 0u;\n', '')
    .replace('      visibilityMask |= 1u << u32(i);\n', '')
    .replace('return AerialVolumeSample(scatter, transView, visibilityMask);',
      'return AtmosphereTransport(scatter, transView);');
  assert.equal(instrumented, fn(source, 'integrateAtmosphereSegment'));
  const original = window.EngineAerialField.build(source);
  assert.equal(fn(output.resolve, 'applyProEffectsAtmosLayer'), fn(original.resolve, 'applyProEffectsAtmosLayer'));
});

test('pruned producer reads no G-buffer and uses one 3D spectral output binding', () => {
  const pruned = selector.selectStageModuleSource(output.producer, 'aerialVolumeMain');
  assert.match(pruned, /texture_storage_3d<rgba32float, write>/);
  const masked = selector.maskStageComments(pruned);
  const bodies = masked.replace(/@group\([^;]+;/g, '');
  // Stage selection retains global declarations; only reachable uses own resources.
  const group1 = [...masked.matchAll(/@group\(1\)\s*@binding\((\d+)\)\s*var\s+(\w+)[^;]*;/g)]
    .filter(([, , name]) => new RegExp(`\\b${name}\\b`).test(bodies)).map(m => Number(m[1]));
  assert.deepEqual(group1, [10]);
  assert.doesNotMatch(pruned, /textureLoad\(gbuf/);
  assert.match(fn(pruned, 'aerialVolumeMain'), /heightAboveGravityBody\(uCamPos\(\) \+ rd \* closest\) < 0.0/);
  assert.match(pruned, /textureStore\(aerialField, coord, vec4f\(0.0\)\)/);
  for (const text of [output.producer, output.resolve])
    assert.doesNotMatch(text, /@compute\s*@workgroup_size\([^)]*\)\s*(?:struct|const|@compute)/);
});

test('resolve preserves finite-primary scope and a single explicit canonical fallback', () => {
  const entry = fn(output.resolve, 'atmosphereMain');
  assert.match(entry, /hit.t > 0.0 && hit.isRing < 0.5/);
  assert.equal((entry.match(/integrateAtmosphereToResolvedSurface\(/g) ?? []).length, 1);
  assert.match(fn(output.resolve, 'aerialVolumeLookup'), /record.a != signature/);
  assert.match(fn(output.resolve, 'aerialVolumeLookup'), /distance <= AERIAL_VOLUME_FAR/);
  assert.match(fn(output.resolve, 'aerialVolumeLookup'), /weight <= 0.0/);
  assert.match(output.resolve, /texture_storage_3d<rgba32float, read>/);
  assert.doesNotMatch(entry, /Rescale|atmosphere\.a/);
});

test('fractional node rays retain actual eye, coverage-sample and native UV conventions', () => {
  const fractional = fn(output.producer, 'aerialVolumeScreenUv')
    .replace('fn aerialVolumeScreenUv(pixel: vec2f,', 'fn proScreenUv(pixel: vec2i,');
  assert.equal(fractional, fn(source, 'proScreenUv'));
  assert.match(fn(output.producer, 'aerialVolumeMain'), /localPixel \+ vec2f\(uEyeOffsetX\(\), 0.0\)/);
});

test('generated full and pruned RGB volume modules validate across relief and cloud variants', t => {
  const validator = process.env.AIR_WGSL_VALIDATOR ?? new URL('../native/target/debug/wgsl-validate.exe', import.meta.url);
  if (!existsSync(validator)) { t.skip('WGSL validator unavailable'); return; }
  for (const globalRelief of [false, true]) for (const cloudTransport of [false, true]) {
    const graph = manifest.buildRayPassWGSL(provider, 'atmosphere', { ...params, globalRelief, cloudTransport });
    const built = buildAerialVolume(window, graph, options);
    for (const [kind, entry] of [['producer', 'aerialVolumeMain'], ['resolve', 'atmosphereMain']])
      for (const module of [built[kind], selector.selectStageModuleSource(built[kind], entry)]) {
        const child = spawnSync(validator instanceof URL ? fileURLToPath(validator) : validator,
          [], { input: module, encoding: 'utf8', timeout: 30000 });
        assert.ifError(child.error);
        assert.equal(child.status, 0, `${kind}: ${child.stdout}\n${child.stderr}`);
      }
  }
});
