import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadHeadlessRhiHost } from './helpers/headless-rhi-host.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildAerialVolume } from '../shaders/webgpu/aerial-volume.mjs';
import { createAerialVolumeLayout, aerialVolumeSlice, aerialVolumeDepth, aerialVolumeViewNode } from '../engine/render/aerial-volume-layout.mjs';

const [dawn, destination, mode = 'full'] = process.argv.slice(2);
assert.ok(dawn && destination && ['full', 'storage-only'].includes(mode),
  'Usage: aerial-volume-gpu <dawn/index.js> <fresh-output> [full|storage-only]');
const out = resolve(destination); await mkdir(out);
const save = (name, value) => writeFile(join(out, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx' });
const report = { mode, passed: false, errors: [], compilation: [],
  scope: 'Actual volume producer/resolve compilation and generated lookup 3D storage controls; not real scene dispatch, image, cost or FPS' };
const deadline = setTimeout(() => { console.error('Aerial volume owner deadline180s; no automatic retry'); process.exit(124); }, 180000);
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
      const window = host.window, manifest = window.EngineRayPassManifest, selector = window.EngineWgslModuleSelector;
      const ray = manifest.createRuntimeRaySourceProvider(window.EngineShaderChunks.webgpuRay);
      const canonical = manifest.buildRayPassWGSL(ray, 'atmosphere', {
        maxSpheres: 32, worldGeometry: true, primaryWater: false, primarySkyDeferred: false,
        pruneStageFunctions: false, globalRelief: true, cloudTransport: false, lineLighting: true,
      });
      const pair = buildAerialVolume(window, canonical, { tilePixels: 16, depthSegments: 32, farDistance: 1e6, depthScale: 1 });
      await save('sources.json', host.provenance);
      async function compile(label, code, entryPoint) {
        await save(`${label}.wgsl`, code);
        const module = device.createShaderModule({ code });
        const info = await module.getCompilationInfo();
        assert.deepEqual(info.messages.filter(m => m.type === 'error').map(m => m.message), []);
        const start = performance.now();
        const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } });
        report.compilation.push({ label, apiWaitMs: performance.now() - start });
        return pipeline;
      }
      report.graphs = {};
      for (const [kind, entry] of [['producer', 'aerialVolumeMain'], ['resolve', 'atmosphereMain']]) {
        const code = selector.selectStageModuleSource(pair[kind], entry);
        report.graphs[kind] = createHash('sha256').update(code).digest('hex');
        if (mode === 'full') await compile(kind, code, entry);
        else await save(`${kind}.wgsl`, code);
      }

      const constants = pair.resolve.match(/const AERIAL_VOLUME_TILE:[\s\S]*?const AERIAL_VOLUME_LOG_RANGE:[^;]+;/)[0];
      const functions = ['aerialVolumeGrid', 'aerialVolumeLogOnePlus', 'aerialVolumeDepth', 'aerialVolumeFinite', 'aerialVolumeLookup']
        .map(name => selector.functionRange(pair.resolve, name).text).join('\n');
      const header = `struct AtmosphereTransport { scatter: vec3f, transmission: vec3f }
struct AerialVolumeLookup { value: AtmosphereTransport, valid: bool }
fn uResolution() -> vec2f { return vec2f(5.0, 3.0); }
fn uGravityBodyRadius() -> f32 { return 6371000.0; }
${constants}`;
      const cases = [[0, 0, 0], [0, 0, 1e-4], [2, 1, 10], [4, 2, 1e6], [4, 0, 1000], [0, 2, 1], [2, 1, -1], [2, 1, 1e6 + 1]];
      const seedCode = `${header}
@group(0) @binding(0) var<uniform> mode: vec4u;
@group(0) @binding(1) var aerialField: texture_storage_3d<rgba32float, write>;
${selector.functionRange(pair.resolve, 'aerialVolumeDepth').text}
@compute @workgroup_size(1) fn seed(@builtin(global_invocation_id) id: vec3u) {
  let coord = vec3i(i32(id.x * 2u), i32(id.y), i32(id.z));
  var scatter = vec3f(0.2 * f32(id.x), 0.3 * f32(id.y), 0.01 * f32(id.z));
  var transmission = vec3f(0.9, 0.8, 0.7) - vec3f(0.001, 0.002, 0.003) * f32(id.z);
  var marker = 4096.0;
  if (mode.x == 1u) { marker = 0.0; }
  if (mode.x == 2u && id.x == 1u) { marker = 2048.0; }
  if (mode.x == 3u) { transmission.x = bitcast<f32>(mode.y); }
  if (id.z == 0u) { scatter = vec3f(0.0); transmission = vec3f(1.0); marker = 4097.0; }
  textureStore(aerialField, coord, vec4f(scatter, marker));
  textureStore(aerialField, coord + vec3i(1, 0, 0), vec4f(transmission, aerialVolumeDepth(id.z)));
}`;
      const readCode = `${header}
@group(0) @binding(0) var aerialField: texture_storage_3d<rgba32float, read>;
@group(0) @binding(1) var<storage, read_write> result: array<vec4f>;
${functions}
@compute @workgroup_size(1) fn readValues(@builtin(global_invocation_id) id: vec3u) {
  let inputs = array<vec3f, ${cases.length}>(${cases.map(c => `vec3f(${c.map(x => Number(x).toExponential(9)).join(', ')})`).join(',')});
  let input = inputs[id.x];
  let lookup = aerialVolumeLookup(vec2u(input.xy), input.z);
  result[id.x * 2u] = vec4f(lookup.value.scatter, select(0.0, 1.0, lookup.valid));
  result[id.x * 2u + 1u] = vec4f(lookup.value.transmission, 1.0);
}`;
      const seed = await compile('storage-seed', seedCode, 'seed');
      const read = await compile('storage-read', readCode, 'readValues');
      const layout = createAerialVolumeLayout({ ...pair.volumeConfig, width: 5, height: 3,
        maxTextureDimension3D: device.limits.maxTextureDimension3D, maxBytes: 1024 ** 2 });
      const texture = own(device.createTexture({ dimension: '3d', size: [layout.textureWidth, layout.rows, layout.slices],
        format: 'rgba32float', usage: GPUTextureUsage.STORAGE_BINDING }));
      const view = texture.createView();
      const modeBuffer = own(device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      const size = cases.length * 32;
      const result = own(device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }));
      const mapped = own(device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
      const seedGroup = device.createBindGroup({ layout: seed.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: modeBuffer } }, { binding: 1, resource: view }] });
      const readGroup = device.createBindGroup({ layout: read.getBindGroupLayout(0), entries: [
        { binding: 0, resource: view }, { binding: 1, resource: { buffer: result } }] });
      const samples = []; let maxError = 0;
      for (let mode = 0; mode < 4; mode++) {
        device.queue.writeBuffer(modeBuffer, 0, new Uint32Array([mode, 0x7fc00000, 0, 0]));
        const encoder = device.createCommandEncoder();
        for (const [pipeline, group, dispatch] of [[seed, seedGroup, [layout.columns, layout.rows, layout.slices]], [read, readGroup, [cases.length, 1, 1]]]) {
          const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group);
          pass.dispatchWorkgroups(...dispatch); pass.end();
        }
        encoder.copyBufferToBuffer(result, 0, mapped, 0, size); device.queue.submit([encoder.finish()]);
        await mapped.mapAsync(GPUMapMode.READ);
        const values = Array.from(new Float32Array(mapped.getMappedRange().slice(0))); mapped.unmap();
        cases.forEach(([x, y, distance], i) => {
          const slice = aerialVolumeSlice(layout, distance);
          let valid = slice !== null, signature = null, expectedS = [0, 0, 0], expectedT = [0, 0, 0];
          if (valid) {
            const location = [...aerialVolumeViewNode(layout, x, y), slice];
            const low = location.map(Math.floor), fraction = location.map((v, axis) => v - low[axis]);
            const nearDepth = aerialVolumeDepth(layout, low[2]);
            const farDepth = aerialVolumeDepth(layout, Math.min(low[2] + 1, layout.depthSegments));
            fraction[2] = farDepth === nearDepth ? 0 : (distance - nearDepth) / (farDepth - nearDepth);
            for (let corner = 0; corner < 8; corner++) {
              const upper = [corner & 1, corner >> 1 & 1, corner >> 2 & 1];
              const weight = upper.reduce((w, v, axis) => w * (v ? fraction[axis] : 1 - fraction[axis]), 1);
              if (weight <= 0) continue;
              const p = low.map((v, axis) => Math.min(v + upper[axis], [layout.columns - 1, layout.rows - 1, layout.depthSegments][axis]));
              let marker = mode === 1 ? 0 : mode === 2 && p[0] === 1 ? 2048 : 4096;
              if (p[2] === 0) marker = 4097;
              if (marker === 0 || mode === 3 && p[2] !== 0) { valid = false; break; }
              if (marker !== 4097) {
                if (signature !== null && signature !== marker) { valid = false; break; }
                signature = marker;
              }
              const s = p[2] === 0 ? [0, 0, 0] : [.2 * p[0], .3 * p[1], .01 * p[2]];
              const t = p[2] === 0 ? [1, 1, 1] : [.9 - .001 * p[2], .8 - .002 * p[2], .7 - .003 * p[2]];
              expectedS = expectedS.map((v, channel) => v + s[channel] * weight);
              expectedT = expectedT.map((v, channel) => v + t[channel] * weight);
            }
          }
          if (!valid) { expectedS = [0, 0, 0]; expectedT = [1, 1, 1]; }
          assert.equal(values[i * 8 + 3], Number(valid), `valid mode${mode}/case${i}`);
          for (const [offset, expected] of [[0, expectedS], [4, expectedT]]) expected.forEach((v, channel) => {
            const actual = values[i * 8 + offset + channel], error = Math.abs(actual - v);
            assert.ok(Number.isFinite(actual) && error <= 3e-6, `mode${mode}/case${i}: ${actual} vs ${v}`);
            maxError = Math.max(maxError, error);
          });
        });
        samples.push({ mode, values });
      }
      await save('samples.json', { cases, samples }); report.cases = cases.length * 4; report.maxError = maxError;
      const validation = await device.popErrorScope(); if (validation) report.errors.push(validation.message);
      assert.deepEqual(report.errors, []); report.passed = true;
    } finally { for (const resource of owned) resource.destroy(); device.destroy(); }
  });
} catch (error) { report.error = String(error.stack ?? error); process.exitCode = 1; }
finally { clearTimeout(deadline); await save('report.json', report); console.log(JSON.stringify(report)); }
