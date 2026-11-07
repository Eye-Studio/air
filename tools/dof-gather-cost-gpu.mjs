import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { packDofGatherFrame } from '../engine/render/dof-gather-frame.mjs';

async function main([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output));
  const context = { window: {} }, sources = {};
  for (const [name, file, factory] of [['baseline', 'ray-dof-gather.js', 'createRayDofGatherWGSL'], ['binned', 'ray-dof-binned-gather.js', 'createRayDofBinnedGatherWGSL']]) {
    vm.runInNewContext(await readFile(new URL('../shaders/webgpu/' + file, import.meta.url), 'utf8'), context);
    sources[name] = context.window.EngineShaderChunks.webgpuRay[factory]();
    await writeFile(join(output, name + '.wgsl'), sources[name]);
  }
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.equal(adapter?.info.isFallbackAdapter, false); assert.ok(adapter.features.has('timestamp-query'), 'Hardware timestamps required; no CPU-time substitute');
    const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] }), owned = [], errors = []; let closing = false;
    device.addEventListener('uncapturederror', e => errors.push(e.error.message));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    try {
      const width = 480, height = 270, iterations = 12;
      const texture = (size, usage, mipLevelCount = 1) => { const t = device.createTexture({ size, format: 'rgba16float', usage, mipLevelCount }); owned.push(t); return t; };
      const buffer = (size, usage) => { const b = device.createBuffer({ size, usage }); owned.push(b); return b; };
      const inputs = Array.from({ length: 3 }, () => texture([width, height], GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, 6));
      const outputs = Array.from({ length: 2 }, () => texture([width, height], GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC));
      const frame = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      const pipelines = {}, groups = {};
      for (const [name, source] of Object.entries(sources)) {
        const module = device.createShaderModule({ code: source }), messages = (await module.getCompilationInfo()).messages;
        assert.ok(!messages.some(m => m.type === 'error'), JSON.stringify(messages));
        const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'dofGatherMain' } });
        pipelines[name] = pipeline;
        groups[name] = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: frame } }, ...inputs.map((t, i) => ({ binding: i + 1, resource: t.createView() })),
          { binding: 4, resource: sampler }, ...outputs.map((t, i) => ({ binding: i + 5, resource: t.createView() })),
        ] });
      }
      const queries = device.createQuerySet({ type: 'timestamp', count: iterations * 2 }); owned.push(queries);
      const resolved = buffer(iterations * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC);
      const read = buffer(iterations * 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      const probe = buffer(512, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ), results = [];
      for (const kind of ['near', 'far', 'mixed']) {
        for (let p = 0; p < 3; p++) for (let level = 0; level < 6; level++) {
          const w = Math.max(1, width >> level), h = Math.max(1, height >> level), data = new Uint16Array(w * h * 4);
          const activeNear = kind !== 'far', activeFar = kind !== 'near';
          const value = p === 2 ? [activeNear ? 0x4e00 : 0, activeFar ? 0x4e00 : 0, 0, 0] :
            ((p === 0 && activeNear) || (p === 1 && activeFar)) ? [0x4400, 0x4000, 0x3c00, 0x3800] : [0, 0, 0, 0];
          for (let i = 0; i < w * h; i++) data.set(value, i * 4);
          device.queue.writeTexture({ texture: inputs[p], mipLevel: level }, data, { bytesPerRow: w * 8 }, [w, h]);
        }
        for (const mode of [1, 2, 3]) {
          device.queue.writeBuffer(frame, 0, packDofGatherFrame({ size: [width, height], mode, seed: 0 }));
          // Baseline/candidate/baseline brackets detect obvious component drift.
          for (const [cohort, name] of ['baseline', 'binned', 'baseline'].entries()) {
            const encoder = device.createCommandEncoder();
            for (let i = 0; i < iterations; i++) {
              const pass = encoder.beginComputePass({ timestampWrites: { querySet: queries, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 } });
              pass.setPipeline(pipelines[name]); pass.setBindGroup(0, groups[name]); pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8)); pass.end();
            }
            encoder.resolveQuerySet(queries, 0, iterations * 2, resolved, 0); encoder.copyBufferToBuffer(resolved, 0, read, 0, iterations * 16);
            outputs.forEach((texture, p) => encoder.copyTextureToBuffer({ texture, origin: [240, 135] }, { buffer: probe, offset: p * 256, bytesPerRow: 256 }, [1, 1]));
            device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
            const raw = Buffer.from(read.getMappedRange().slice(0)); read.unmap();
            await writeFile(join(output, `${kind}-${mode}-${cohort}.timestamps.bin`), raw);
            assert.equal(await device.popErrorScope(), null); device.pushErrorScope('validation');
            const ticks = Array.from({ length: iterations * 2 }, (_, i) => raw.readBigUInt64LE(i * 8));
            const ms = Array.from({ length: iterations }, (_, i) => { assert.ok(ticks[i * 2 + 1] >= ticks[i * 2]); return Number(ticks[i * 2 + 1] - ticks[i * 2]) / 1e6; });
            const sorted = ms.slice(2).sort((a, b) => a - b), medianMs = (sorted[4] + sorted[5]) / 2;
            await probe.mapAsync(GPUMapMode.READ); const bytes = Buffer.from(probe.getMappedRange().slice(0)); probe.unmap();
            for (let p = 0; p < 2; p++) for (let c = 0; c < 4; c++) {
              const active = p === 0 ? kind !== 'far' : kind !== 'near';
              const expected = active ? [0x4400, 0x4000, 0x3c00, 0x3800][c] : 0;
              assert.ok(Math.abs(bytes.readUInt16LE(p * 256 + c * 2) - expected) <= 2, `${kind}/${mode}/${name} constant probe`);
            }
            results.push({ kind, mode, cohort, name, medianMs, ms, discarded: 2, positiveIntervals: ms.filter(v => v > 0).length, medianResolved: medianMs > 0 });
          }
        }
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { passed: true, scope: 'Single gather GPU timestamps over constant synthetic 480x270 half-resolution planes; not game/frame/FPS, compilation or full-chain cost', size: [width, height], sourceSha256: Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')])), adapter: adapter.info.description, results, errors };
    } finally { owned.forEach(r => r.destroy()); closing = true; device.destroy(); }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, results: report.results.map(({ ms, ...rest }) => rest) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
