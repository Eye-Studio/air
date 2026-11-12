import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadHeadlessRhiHost } from '../tools/helpers/headless-rhi-host.mjs';

const host = await loadHeadlessRhiHost({ gpu: {
  requestAdapter() { throw Error('Source audit must not request GPU'); },
  getPreferredCanvasFormat() { return 'bgra8unorm'; },
} });
const { EngineRayPassManifest: manifest, EngineAerialField: field,
  EngineWgslModuleSelector: selector, EngineShaderChunks: chunks } = host.window;
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  primarySkyDeferred: false, pruneStageFunctions: false, globalRelief: true,
  cloudTransport: false, lineLighting: true };

test('legacy and runtime providers keep distinct typed aerial packing and composition', () => {
  const source = manifest.buildRayPassWGSL(chunks.webgpuRay, 'atmosphere', params);
  const built = field.build(source);
  const producer = selector.functionRange(built.producer, 'aerialFieldMain').text;
  assert.match(producer, /textureStore\(aerialField, coord, atmosphereLayer\)/);
  assert.match(built.producer, /aerialField: texture_storage_2d<rgba32float, write>/);
  assert.match(selector.functionRange(built.resolve, 'aerialFieldRescaleLayer').text,
    /leaderLayer\.a/);

  const runtime = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(chunks.webgpuRay), 'atmosphere', params);
  assert.notEqual(runtime, source);
  const effects = selector.functionRange(runtime, 'applyProEffectsAtmos').text;
  assert.match(effects, /var atmosphereLayer: AtmosphereTransport/);
  assert.match(effects, /color \* atmosphereLayer\.transmission \+ atmosphereLayer\.scatter/);
  const rgb = field.build(runtime);
  const produce = selector.functionRange(rgb.producer, 'aerialFieldMain').text;
  assert.match(produce, /vec2i\(coarse \* vec2u\(2u, 1u\)\)/);
  assert.match(produce, /vec4f\(atmosphereLayer.scatter, 1.0\)/);
  assert.match(produce, /coord \+ vec2i\(1, 0\), vec4f\(atmosphereLayer.transmission, 0.0\)/);
  const resolve = selector.functionRange(rgb.resolve, 'atmosphereMain').text;
  assert.match(resolve, /var reuse = leaderRecord.a >= 0.0/);
  assert.match(resolve, /if \(!reuse\)/);
  assert.match(resolve, /all\(atmosphereLayer.scatter <= vec3f\(3.402823466e38\)\)/);
  assert.equal((resolve.match(/integrateAtmosphereToResolvedSurface\(/g) ?? []).length, 1, 'one canonical fallback call site, including overflow');
  assert.match(resolve, /fieldCoord \+ vec2i\(1, 0\)/);
  assert.match(resolve, /AtmosphereTransport\(vec3f\(0.0\), vec3f\(1.0\)\)/);
  assert.match(resolve, /atmosphereLayer = integrateAtmosphereToResolvedSurface\(rd, hit.t\)/);
  assert.match(selector.functionRange(rgb.resolve, 'applyProEffectsAtmosLayer').text,
    /color \* atmosphereLayer.transmission \+ atmosphereLayer.scatter/);
  for (const name of ['integrateAtmosphereToResolvedSurface', 'globalReliefField', 'intersectGlobalReliefDistance']) {
    assert.equal(selector.functionRange(rgb.producer, name).text, selector.functionRange(runtime, name).text);
    assert.equal(selector.functionRange(rgb.resolve, name).text, selector.functionRange(runtime, name).text);
  }
  assert.throws(() => field.build(runtime + '\n// unapproved source mutation'), /canonical/);
});

test('generated RGB channel rescaling has stable homogeneous Beer limits', () => {
  const runtime = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(chunks.webgpuRay), 'atmosphere', params);
  const rgb = field.build(runtime);
  const jsBody = name => selector.functionRange(rgb.resolve, name).text
    .slice(selector.functionRange(rgb.resolve, name).text.indexOf('{') + 1, -1)
    .replaceAll('let ', 'const ').replaceAll('vec2f(', 'pair(')
    .replaceAll('aerialFieldOneMinusExpNeg(', 'opacity(');
  const opacity = new Function('x', 'exp', jsBody('aerialFieldOneMinusExpNeg'));
  const channel = new Function('transmission', 'scatter', 'ratio', 'pair', 'log', 'exp', 'opacity', jsBody('aerialFieldRescaleChannel'));
  const scale = (t, s, r) => channel(t, s, r, (...v) => v, Math.log, Math.exp, x => opacity(x, Math.exp));
  assert.deepEqual(scale(0.5, 2, 0), [0, 1]);
  assert.deepEqual(scale(0, 2, 0.5), [2, 0]);
  assert.deepEqual(scale(1, 2, 1.5), [3, 1]);
  for (const depth of [1e-12, 1e-8, 1e-4, 0.01, 0.2, 2, 20]) for (const ratio of [0.99, 1, 1.01, 0.5, 2]) {
    const transmission = Math.exp(-depth), scatter = -Math.expm1(-depth) * 2;
    const [s, t] = scale(transmission, scatter, ratio);
    assert.ok(Math.abs(t - Math.exp(-depth * ratio)) < 1e-12);
    assert.ok(Math.abs(s - -Math.expm1(-depth * ratio) * 2) < 1e-11);
  }
});

test('actual Naga validates runtime RGB field and stage-pruned closures', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  const runtimeProvider = manifest.createRuntimeRaySourceProvider(chunks.webgpuRay);
  for (const globalRelief of [false, true]) for (const cloudTransport of [false, true]) {
    const runtime = manifest.buildRayPassWGSL(runtimeProvider, 'atmosphere', { ...params, globalRelief, cloudTransport });
    const built = field.build(runtime);
    for (const [kind, entry] of [['producer', 'aerialFieldMain'], ['resolve', 'atmosphereMain']]) {
      for (const source of [built[kind], selector.selectStageModuleSource(built[kind], entry)]) {
        const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: source, encoding: 'utf8', timeout: 30000 });
        assert.equal(result.status, 0, `${kind}: ${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
      }
    }
  }
});
