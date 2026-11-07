import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

async function main([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  const context = { window: {} };
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/ray-dof-reduce.js', import.meta.url), 'utf8'), context);
  const source = context.window.EngineShaderChunks.webgpuRay.createRayDofReduceWGSL();
  await writeFile(join(output, 'reduce.wgsl'), source);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.equal(adapter?.info.isFallbackAdapter, false);
    const device = await adapter.requestDevice(), owned = [], errors = []; let closing = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const module = device.createShaderModule({ code: source });
      assert.ok(!(await module.getCompilationInfo()).messages.some(m => m.type === 'error'));
      const layout = device.createBindGroupLayout({ entries: Array.from({ length: 8 }, (_, binding) => binding < 4
        ? { binding, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } }
        : { binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } }) });
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: 'dofReduceMain' } });
      const cases = [];
      for (const [width, height] of [[5, 3], [1, 9], [9, 1], [1, 1], [4, 4]]) {
        const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
        const make = (size, format, usage) => { const t = device.createTexture({ size, format, usage }); owned.push(t); return t; };
        const inputs = Array.from({ length: 4 }, () => make([width, height], 'rgba32float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST));
        for (let plane = 0; plane < 4; plane++) {
          const data = new Float32Array(width * height * 4);
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            data.set(plane === 3 ? [x === width - 1 ? 32 : 0, y === height - 1 ? 16 : 0, 0, 0]
              : [x + width * y + plane, 8 + plane, 2, 0.25], (x + width * y) * 4);
          }
          device.queue.writeTexture({ texture: inputs[plane] }, data, { bytesPerRow: width * 16 }, [width, height]);
        }
        const outputs = Array.from({ length: 4 }, () => make([w, h], 'rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST));
        outputs.forEach(texture => device.queue.writeTexture({ texture }, new Uint16Array(w * h * 4).fill(0x7e00), { bytesPerRow: w * 8 }, [w, h]));
        const reads = outputs.map(() => { const b = device.createBuffer({ size: h * 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); owned.push(b); return b; });
        const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [...inputs, ...outputs].map((t, binding) => ({ binding, resource: t.createView() })) });
        for (const omit of [true, false]) {
          const encoder = device.createCommandEncoder();
          if (!omit) { const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); pass.end(); }
          outputs.forEach((texture, i) => encoder.copyTextureToBuffer({ texture }, { buffer: reads[i], bytesPerRow: 256 }, [w, h]));
          device.queue.submit([encoder.finish()]);
          for (let plane = 0; plane < 4; plane++) {
            await reads[plane].mapAsync(GPUMapMode.READ); const raw = Buffer.from(reads[plane].getMappedRange().slice(0)); reads[plane].unmap();
            const words = new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
            if (!omit) await writeFile(join(output, `${width}x${height}-plane${plane}.bin`), raw);
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
              if (omit) { for (let c = 0; c < 4; c++) assert.equal(words[y * 128 + x * 4 + c], 0x7e00); continue; }
              const expected = [0, 0, 0, 0]; let area = 0;
              for (let sy = 0; sy < height; sy++) for (let sx = 0; sx < width; sx++) {
                const a = Math.max(0, Math.min(sx + 1, (x + 1) * width / w) - Math.max(sx, x * width / w)) *
                  Math.max(0, Math.min(sy + 1, (y + 1) * height / h) - Math.max(sy, y * height / h));
                if (!a) continue; area += a;
                if (plane === 3) { expected[0] = Math.max(expected[0], sx === width - 1 ? 32 : 0); expected[1] = Math.max(expected[1], sy === height - 1 ? 16 : 0); }
                else { const value = [sx + width * sy + plane, 8 + plane, 2, .25]; value.forEach((v, c) => expected[c] += v * a); }
              }
              for (let c = 0; c < 4; c++) {
                const reference = plane === 3 ? expected[c] : expected[c] / area;
                const actual = decodeHalf(words[y * 128 + x * 4 + c]);
                assert.ok(Math.abs(actual - reference) <= Math.max(.001, Math.abs(reference) / 1000), `${width}x${height} plane${plane} ${x},${y},${c}: ${actual} != ${reference}`);
              }
            }
          }
        }
        cases.push({ source: [width, height], target: [w, h], planes: 4, omittedDispatchPoison: true });
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { passed: true, scope: 'Standalone exact DOF reduction; not game bokeh or FPS acceptance', sourceSha256: createHash('sha256').update(source).digest('hex'), adapter: adapter.info.description, cases, errors };
    } finally { owned.forEach(r => r.destroy()); closing = true; device.destroy(); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
