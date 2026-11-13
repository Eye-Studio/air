import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

export async function run(dawn, output) {
  const h = await loadRayTransport('glass');
  const header = h.ray.createRayHeaderWGSL(32, true).match(/struct Hit\s*\{[\s\S]*?\};/)[0];
  const flags = h.builder.functionRange(h.ray.createRayProGBufferCommonWGSL(), 'unpackHitFlags').text;
  const bindings = [0, 1, 2, 3].map(i => `@group(0) @binding(${i}) var gbufHit${i}: texture_storage_2d<rgba32float, read>;`).join('\n');
  const code = header + flags + bindings + h.ray.createRayProGBufferLoadWGSL() + `
@group(0) @binding(4) var<storage,read_write> result:array<vec4f>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id:vec3u){
 let hit=loadPrimaryHit(vec2i(i32(id.x),0));let i=id.x*4u;
 result[i]=vec4f(hit.color,hit.reflectivity);result[i+1u]=vec4f(hit.normal,hit.t);
 result[i+2u]=vec4f(hit.uv,hit.roughness,hit.emission);
 result[i+3u]=vec4f(hit.isGravityBody,hit.isCharacter,hit.isRing,hit.sphereId);
}`;
  const api = await import(pathToFileURL(dawn)); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice(), resources = [], errors = [];
    const own = resource => (resources.push(resource), resource);
    device.addEventListener('uncapturederror', event => errors.push(event.error.message));
    const timer = setTimeout(() => device.destroy(), 30000);
    try {
      device.pushErrorScope('validation');
      const module = device.createShaderModule({ code });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
      const textures = [
        [0, 1, 0, 378035168, 0, 1, 0, 10],
        [.25, .5, .75, .5, .25, .5, .75, .5],
        [.25, 2, 128, -1, .25, 2, 0, -1],
        [999, -999, 0, 0, 999, -999, 0, 0],
      ].map(values => {
        const texture = own(device.createTexture({ size: [2, 1], format: 'rgba32float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST }));
        device.queue.writeTexture({ texture }, new Float32Array(values), { bytesPerRow: 32 }, [2, 1]);
        return texture;
      });
      const result = own(device.createBuffer({ size: 128, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }));
      const readback = own(device.createBuffer({ size: 128, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: textures.map((t, binding) => ({ binding, resource: t.createView() })).concat({ binding: 4, resource: { buffer: result } }) });
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(2); pass.end();
      encoder.copyBufferToBuffer(result, 0, readback, 0, 128); device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const values = Array.from(new Float32Array(readback.getMappedRange().slice(0))); readback.unmap();
      assert.deepEqual(values.slice(0, 16), [.25, .5, .75, .5, 0, 1, 0, 378035168, 0, 0, .25, 2, 0, 0, 0, -1]);
      assert.deepEqual(values.slice(24, 28), [999, -999, .25, 2], 'Ordinary hit retains its own UV');
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { adapter: adapter.info.description, values, errors, passed: true, gamePerformanceAccepted: false };
    } finally {
      await device.queue.onSubmittedWorkDone().catch(() => {});
      for (const resource of resources.reverse()) resource.destroy();
      clearTimeout(timer); device.destroy();
    }
  });
  await mkdir(output, { recursive: true });
  await writeFile(new URL('consumer.wgsl', pathToFileURL(output + '/')), code);
  await writeFile(new URL('report.json', pathToFileURL(output + '/')), JSON.stringify(report, null, 2));
  return report;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(...process.argv.slice(2)).then(x => console.log(JSON.stringify(x))).catch(error => { console.error(error); process.exitCode = 1; });
}
