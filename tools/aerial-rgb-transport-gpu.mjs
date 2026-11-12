import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadHeadlessRhiHost } from './helpers/headless-rhi-host.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const [dawn, destination, mode = 'full'] = process.argv.slice(2);
if (!dawn || !destination || !['full', 'storage-only', 'resolve-and-storage'].includes(mode)) throw Error('Usage: aerial-rgb-transport-gpu <dawn/index.js> <fresh-output> [full|storage-only|resolve-and-storage]');
const out = resolve(destination); await mkdir(out);
const save = (name, value) => writeFile(join(out, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx' });
const report = { mode, scope: 'Actual RGB field pipeline compilation and isolated rescaler/storage; storage-only skips field pipelines; not scene image, spatial reuse or FPS', passed: false, errors: [] };
const deadline = setTimeout(() => { console.error('Aerial RGB owner deadline180s; no retry'); process.exit(124); }, 180000);
try {
  const api = await import(pathToFileURL(resolve(dawn)).href); Object.assign(globalThis, api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    report.adapter = { vendor: adapter.info.vendor, device: adapter.info.device, description: adapter.info.description };
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 8 } });
    const owned = [], own = x => (owned.push(x), x);
    device.addEventListener('uncapturederror', e => report.errors.push(e.error.message));
    try {
      device.pushErrorScope('validation');
      const host = await loadHeadlessRhiHost({ gpu, globals: api.globals });
      await save('sources.json', host.provenance);
      const root = host.window, manifest = root.EngineRayPassManifest;
      const ray = manifest.createRuntimeRaySourceProvider(root.EngineShaderChunks.webgpuRay);
      const canonical = manifest.buildRayPassWGSL(ray, 'atmosphere', {
        maxSpheres: 32, worldGeometry: true, primaryWater: false, primarySkyDeferred: false,
        pruneStageFunctions: false, globalRelief: true, cloudTransport: false, lineLighting: true,
      });
      const pair = root.EngineAerialField.build(canonical), selector = root.EngineWgslModuleSelector;
      report.compilation = [];
      async function compile(label, code, entryPoint) {
        await save(label + '.wgsl', code);
        const module = device.createShaderModule({ code });
        const info = await module.getCompilationInfo();
        const errors = info.messages.filter(m => m.type === 'error').map(m => m.message);
        assert.deepEqual(errors, []);
        const start = performance.now();
        const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } });
        report.compilation.push({ label, apiWaitMs: performance.now() - start });
        return pipeline;
      }
      if (mode === 'full') for (const [kind, entry] of [['producer', 'aerialFieldMain'], ['resolve', 'atmosphereMain']])
        await compile(kind, selector.selectStageModuleSource(pair[kind], entry), entry);
      if (mode === 'resolve-and-storage') await compile('resolve', selector.selectStageModuleSource(pair.resolve, 'atmosphereMain'), 'atmosphereMain');
      const helpers = ['aerialFieldOneMinusExpNeg', 'aerialFieldRescaleChannel', 'aerialFieldRescaleLayer']
        .map(name => selector.functionRange(pair.resolve, name).text).join('\n');
      const cases = [0, 1, Math.fround(Math.exp(-1e-6)), Math.fround(Math.exp(-0.2)), Math.fround(Math.exp(-2)), Math.fround(Math.exp(-20))]
        .flatMap(t => [0, 0.5, 1, 1.01, 2].map(ratio => ({ t, ratio, scatter: [0.2, 0.7, 2] })));
      const literals = cases.map(c => `vec4f(${c.t}, ${c.ratio}, 0.0, 0.0)`).join(',\n');
      const code = `struct AtmosphereTransport { scatter: vec3f, transmission: vec3f }
${helpers}
@group(0) @binding(0) var field: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(1) fn seed(@builtin(global_invocation_id) id:vec3u) {
  let values = array<vec4f, ${cases.length}>(${literals});
  if (id.x >= ${cases.length}u) { return; }
  textureStore(field, vec2i(i32(id.x * 2u), 0), vec4f(0.2, 0.7, 2.0, 1.0));
  textureStore(field, vec2i(i32(id.x * 2u + 1u), 0), vec4f(values[id.x].x, values[id.x].x * 0.5, values[id.x].x * 0.25, values[id.x].y));
}`;
      const readCode = `struct AtmosphereTransport { scatter: vec3f, transmission: vec3f }
${helpers}
@group(0) @binding(0) var field: texture_storage_2d<rgba32float, read>;
@group(0) @binding(1) var<storage, read_write> results: array<vec4f>;
@compute @workgroup_size(1) fn readTransport(@builtin(global_invocation_id) id:vec3u) {
  if (id.x >= ${cases.length}u) { return; }
  let s = textureLoad(field, vec2i(i32(id.x * 2u), 0));
  let t = textureLoad(field, vec2i(i32(id.x * 2u + 1u), 0));
  let value = aerialFieldRescaleLayer(AtmosphereTransport(s.rgb, t.rgb), t.a);
  results[id.x * 2u] = vec4f(value.scatter, 1.0);
  results[id.x * 2u + 1u] = vec4f(value.transmission, 1.0);
}`;
      const seed = await compile('storage-seed', code, 'seed'), read = await compile('storage-read', readCode, 'readTransport');
      const size = cases.length * 32;
      const texture = own(device.createTexture({ size: [cases.length * 2, 1], format: 'rgba32float', usage: GPUTextureUsage.STORAGE_BINDING }));
      const result = own(device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }));
      const mapped = own(device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
      const encoder = device.createCommandEncoder();
      for (const [pipeline, entries] of [[seed, [{ binding: 0, resource: texture.createView() }]],
        [read, [{ binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer: result } }]]]) {
        const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
        pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
        pass.dispatchWorkgroups(cases.length); pass.end();
      }
      encoder.copyBufferToBuffer(result, 0, mapped, 0, size); device.queue.submit([encoder.finish()]);
      await mapped.mapAsync(GPUMapMode.READ);
      const values = Array.from(new Float32Array(mapped.getMappedRange().slice(0))); mapped.unmap();
      let maxError = 0;
      cases.forEach((c, i) => c.scatter.forEach((s, channel) => {
        const t = Math.fround(c.t * [1, 0.5, 0.25][channel]);
        const r = Math.fround(c.ratio);
        const expectedT = r === 0 ? 1 : Math.pow(t, r);
        const expectedS = r === 0 ? 0 : t === 1 ? Math.fround(s) * r : Math.fround(s) * (1 - expectedT) / (1 - t);
        for (const [actual, expected] of [[values[i * 8 + channel], expectedS], [values[i * 8 + 4 + channel], expectedT]]) {
          assert.ok(Number.isFinite(actual)); const error = Math.abs(actual - expected); maxError = Math.max(maxError, error);
          assert.ok(error <= 2e-6 * Math.max(1, Math.abs(expected)), `case${i}/channel${channel}: ${actual} vs ${expected}`);
        }
      }));
      await save('samples.json', { cases, values }); report.cases = cases.length; report.maxError = maxError;
      const validation = await device.popErrorScope(); if (validation) report.errors.push(validation.message);
      assert.deepEqual(report.errors, []); report.passed = true;
    } finally { for (const resource of owned) resource.destroy(); device.destroy(); }
  });
} catch (error) { report.error = String(error.stack ?? error); process.exitCode = 1; }
finally { clearTimeout(deadline); await save('report.json', report); console.log(JSON.stringify(report)); }
