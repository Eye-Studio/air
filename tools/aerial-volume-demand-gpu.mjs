import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildAerialVolumeDemand } from '../shaders/webgpu/aerial-volume-demand.mjs';

const [dawn, destination] = process.argv.slice(2);
assert.ok(dawn && destination, 'Dawn module and fresh output required');
const out = resolve(destination); await mkdir(out);
const save = (name, data) => writeFile(join(out, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2), { flag: 'wx' });
const report = { passed: false, errors: [], states: [], scope: 'Actual demand coverage versus GPU brute corner enumeration; no atmospheric integration, scene image or performance acceptance' };
const deadline = setTimeout(() => process.exit(124), 120000);
try {
  const api = await import(pathToFileURL(resolve(dawn)).href); Object.assign(globalThis, api.globals);
  const { window, ray, manifest } = await loadRayTransport('direct');
  const config = { tilePixels: 16, depthSegments: 32, farDistance: 1e6, depthScale: 1 };
  const source = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(ray), 'atmosphere', {
    maxSpheres: 32, worldGeometry: true, primaryWater: false, primarySkyDeferred: false, pruneStageFunctions: false,
  });
  const graph = buildAerialVolumeDemand(window, source, config), selector = window.EngineWgslModuleSelector;
  const actual = selector.selectStageModuleSource(graph.demand, 'aerialDemandMain');
  const entry = selector.functionRange(actual, 'aerialDemandMain');
  const lookup = selector.functionRange(graph.resolve, 'aerialVolumeLookup').text;
  const expression = lookup.match(/  let z = ([\s\S]*?);\n/)[1];
  const bruteEntry = `fn aerialDemandMain(@builtin(global_invocation_id) gid: vec3u) {
  let grid = aerialVolumeGrid();
  if (any(gid.xy >= grid)) { return; }
  let view = vec2u(uResolution());
  if (any(view > vec2u(65536u))) { textureStore(aerialDemand, vec2i(gid.xy), vec4u(AERIAL_VOLUME_SEGMENTS + 1u)); return; }
  var maximum = 0u;
  for (var y = 0u; y < view.y; y++) { for (var x = 0u; x < view.x; x++) {
    let distance = textureLoad(gbufHit0, proPixelCoord(vec3u(x, y, 0u))).w;
    if (!(distance > 0.0 && distance <= AERIAL_VOLUME_FAR)) { continue; }
    let node = vec2f(vec2u(x, y)) / max(uResolution() - vec2f(1.0), vec2f(1.0)) * vec2f(grid - vec2u(1u));
    let low = vec2u(floor(node));
    let high = min(low + vec2u(1u), grid - vec2u(1u));
    if ((gid.x == low.x || gid.x == high.x) && (gid.y == low.y || gid.y == high.y)) {
      let z = ${expression};
      let upper = min(AERIAL_VOLUME_SEGMENTS, u32(floor(clamp(z, 0.0, f32(AERIAL_VOLUME_SEGMENTS)))) + 1u);
      maximum = max(maximum, upper + 1u);
    }
  } }
  textureStore(aerialDemand, vec2i(gid.xy), vec4u(maximum));
}`;
  const brute = actual.slice(0, entry.start) + bruteEntry + actual.slice(entry.end);
  await save('demand.wgsl', actual); await save('brute.wgsl', brute);
  report.shaderSha256 = createHash('sha256').update(actual).digest('hex');
  await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    report.adapter = { vendor: adapter.info.vendor, device: adapter.info.device };
    const device = await adapter.requestDevice(); device.addEventListener('uncapturederror', e => report.errors.push(e.error.message));
    try {
      device.pushErrorScope('validation');
      const pipelines = [];
      for (const code of [actual, brute]) {
        const module = device.createShaderModule({ code });
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error').map(m => m.message), []);
        pipelines.push(await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'aerialDemandMain' } }));
      }
      for (const [width, height, offset, pattern] of [[1, 1, 0, 'sky'], [1, 1, 0, 'far'], [17, 3, 3, 'sparse'],
        [65, 33, 7, 'mixed'], [513, 321, 3, 'sparse'], [33, 19, 5, 'sky'], [65537, 1, 0, 'domain-fallback']]) {
        const fallback = pattern === 'domain-fallback';
        const grid = [Math.ceil((width - 1) / 16) + 1, Math.ceil((height - 1) / 16) + 1];
        const owned = [], own = value => (owned.push(value), value);
        try {
          const targetWidth = fallback ? 1 : width + offset, targetHeight = fallback ? 1 : height;
          const hits = new Float32Array(targetWidth * targetHeight * 4);
          for (let y = 0; y < targetHeight; y++) for (let x = 0; x < targetWidth; x++) {
            let depth = x < offset ? 1e6 : 0;
            if (pattern === 'far') depth = 1e6;
            if (pattern === 'sparse' && x === offset + 1 && y === 0) depth = 10;
            if (pattern === 'mixed' && x >= offset) depth = [0, -1, NaN, Infinity, .125, 1, 10, 1000, 250000, 1e6][(x + y) % 10];
            hits[(y * targetWidth + x) * 4 + 3] = depth;
          }
          const hit = own(device.createTexture({ size: [targetWidth, targetHeight], format: 'rgba32float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST }));
          device.queue.writeTexture({ texture: hit }, hits, { bytesPerRow: targetWidth * 16 }, [targetWidth, targetHeight]);
          const uniform = own(device.createBuffer({ size: 496, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
          const params = new Float32Array(124); params[0] = width; params[1] = height; params[2] = offset;
          device.queue.writeBuffer(uniform, 0, params);
          const stride = Math.ceil(grid[0] * 4 / 256) * 256, size = stride * grid[1];
          const outputs = [], encoder = device.createCommandEncoder();
          for (const pipeline of pipelines) {
            const texture = own(device.createTexture({ size: grid, format: 'r32uint', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
            const buffer = own(device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })); outputs.push(buffer);
            const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
            pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] }));
            pass.setBindGroup(1, device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [{ binding: 0, resource: hit.createView() }, { binding: 11, resource: texture.createView() }] }));
            pass.dispatchWorkgroups(Math.ceil(grid[0] / 8), Math.ceil(grid[1] / 8)); pass.end();
            encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: stride }, grid);
          }
          device.queue.submit([encoder.finish()]);
          const values = [];
          for (const buffer of outputs) { await buffer.mapAsync(GPUMapMode.READ); values.push(new Uint32Array(buffer.getMappedRange().slice(0))); buffer.unmap(); }
          let nodes = 0, demanded = 0;
          for (let y = 0; y < grid[1]; y++) for (let x = 0; x < grid[0]; x++) {
            const at = y * stride / 4 + x, a = values[0][at], b = values[1][at];
            assert.ok(a <= 33 && a >= b, `${width}/${height} missed column${x}/${y}: ${a}<${b}`);
            if (pattern === 'sky') assert.equal(a, 0);
            if (fallback) assert.equal(a, 33);
            nodes += a; demanded += b;
          }
          if (pattern === 'sparse') assert.ok(nodes < grid[0] * grid[1] * 33);
          const state = { width, height, offset, pattern, columns: grid[0], rows: grid[1], nodes, bruteNodes: demanded };
          report.states.push(state); await save(`state-${report.states.length}.json`, { ...state, actual: Array.from(values[0]), brute: Array.from(values[1]) });
        } finally { for (const resource of owned) resource.destroy(); }
      }
      const validation = await device.popErrorScope(); if (validation) report.errors.push(validation.message);
      assert.deepEqual(report.errors, []); report.passed = true;
    } finally { device.destroy(); }
  });
} catch (error) { report.error = String(error.stack ?? error); process.exitCode = 1; }
finally { clearTimeout(deadline); await save('report.json', report); console.log(JSON.stringify(report)); }
