import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { packDofGatherFrame } from '../engine/render/dof-gather-frame.mjs';

async function main([modulePath, output, variant = 'baseline']) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  assert.ok(['baseline', 'binned'].includes(variant));
  const context = { window: {} };
  vm.runInNewContext(await readFile(new URL(variant === 'binned' ? '../shaders/webgpu/ray-dof-binned-gather.js' : '../shaders/webgpu/ray-dof-gather.js', import.meta.url), 'utf8'), context);
  const source = context.window.EngineShaderChunks.webgpuRay[variant === 'binned' ? 'createRayDofBinnedGatherWGSL' : 'createRayDofGatherWGSL']();
  await writeFile(join(output, 'gather.wgsl'), source);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const module = device.createShaderModule({ code: source }), messages = (await module.getCompilationInfo()).messages;
      assert.ok(!messages.some(m => m.type === 'error'), JSON.stringify(messages));
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'dofGatherMain' } });
      const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); owned.push(uniform);
      const inputs = Array.from({ length: 3 }, () => {
        const t = device.createTexture({ size: [16, 8], mipLevelCount: 5, format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); owned.push(t); return t;
      });
      const outputs = Array.from({ length: 2 }, () => {
        const t = device.createTexture({ size: [16, 8], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }); owned.push(t); return t;
      });
      const reads = outputs.map(() => { const b = device.createBuffer({ size: 8 * 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); owned.push(b); return b; });
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: uniform } }, ...inputs.map((t, i) => ({ binding: i + 1, resource: t.createView() })),
        { binding: 4, resource: sampler }, ...outputs.map((t, i) => ({ binding: i + 5, resource: t.createView() })),
      ] });
      const cases = [];
      const specifications = [
        { name: 'focused', near: [0, 0, 0, 0], far: [0, 0, 0, 0], radii: [0, 0, 0, 0], expected: [[0, 0, 0, 0], [0, 0, 0, 0]] },
        { name: 'near', near: [0x4800, 0x4400, 0x4000, 0x3c00], far: [0, 0, 0, 0], radii: [0x4800, 0, 0, 0], expected: [[8, 4, 2, 1], [0, 0, 0, 0]] },
        { name: 'far', near: [0, 0, 0, 0], far: [0x4c00, 0x4800, 0x4400, 0x3c00], radii: [0, 0x4c00, 0, 0], expected: [[0, 0, 0, 0], [16, 8, 4, 1]] },
        { name: 'coverage', near: [0x4800, 0x4400, 0x4000, 0x3800], far: [0x4400, 0x4000, 0x3c00, 0x3400], radii: [0x4800, 0x4c00, 0, 0], expected: [[8, 4, 2, .5], [4, 2, 1, .25]] },
      ];
      if (variant === 'binned') specifications.push({ name: 'rounded-threshold', near: [0x0030, 0x0010, 0x0008, 0x0002],
        far: [0, 0, 0, 0], radii: [0x3800, 0, 0, 0], tolerance: 2 ** -25,
        expected: [[decodeHalf(0x0030), decodeHalf(0x0010), decodeHalf(0x0008), decodeHalf(0x0002)], [0, 0, 0, 0]] });
      for (const spec of specifications) for (const mode of [1, 2, 3]) {
        const packet = packDofGatherFrame({ size: [16, 8], mode, seed: 27 }); device.queue.writeBuffer(uniform, 0, packet);
        await writeFile(join(output, `${spec.name}-${mode}-frame.bin`), packet);
        for (let plane = 0; plane < 3; plane++) for (let level = 0; level < 5; level++) {
          const w = Math.max(1, 16 >> level), h = Math.max(1, 8 >> level), values = new Uint16Array(w * h * 4);
          const sample = [spec.near, spec.far, spec.radii][plane];
          for (let i = 0; i < w * h; i++) values.set(sample, i * 4);
          device.queue.writeTexture({ texture: inputs[plane], mipLevel: level }, values, { bytesPerRow: w * 8 }, [w, h]);
        }
        const poison = new Uint16Array(16 * 8 * 4).fill(0x7e00);
        outputs.forEach(texture => device.queue.writeTexture({ texture }, poison, { bytesPerRow: 128 }, [16, 8]));
        for (const omit of [true, false]) {
          const encoder = device.createCommandEncoder();
          if (!omit) { const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(2, 1); pass.end(); }
          outputs.forEach((texture, i) => encoder.copyTextureToBuffer({ texture }, { buffer: reads[i], bytesPerRow: 256 }, [16, 8]));
          device.queue.submit([encoder.finish()]);
          for (let plane = 0; plane < 2; plane++) {
            await reads[plane].mapAsync(GPUMapMode.READ); const bytes = Buffer.from(reads[plane].getMappedRange().slice(0)); reads[plane].unmap();
            if (!omit) await writeFile(join(output, `${spec.name}-${mode}-${plane}.bin`), bytes);
            for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) for (let c = 0; c < 4; c++) {
              const word = bytes.readUInt16LE(y * 256 + x * 8 + c * 2);
              if (omit) assert.equal(word, 0x7e00);
              else assert.ok(Math.abs(decodeHalf(word) - spec.expected[plane][c]) < (spec.tolerance ?? .02), `${spec.name}/${mode}/${plane}/${x},${y}/${c}: ${decodeHalf(word)}`);
            }
          }
        }
        cases.push({ name: spec.name, mode, expected: spec.expected, ...(spec.tolerance ? { tolerance: spec.tolerance } : {}), omittedDispatchPoison: true, pixelsPerPlane: 128 });
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { passed: true, variant, scope: 'Exact standalone gather constant-field and coverage gates, not bokeh image quality or FPS', sourceSha256: createHash('sha256').update(source).digest('hex'), adapter: adapter.info.description, cases, errors };
    } finally { owned.forEach(r => r.destroy()); closing = true; device.destroy(); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
