import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createOpticalFocusMotion } from '../shaders/webgpu/optical-focus-motion.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function run([modulePath, output, input = new URL('../.air-agents/optical-primary-motion-format-20261108/gpu/', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output) && isAbsolute(input)); await mkdir(output);
  const sourceReport = await readFile(join(input, 'report.json')), prior = JSON.parse(sourceReport), [W, H] = prior.size;
  assert.equal(prior.executionPassed, true); const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const load = async name => { const b = await readFile(join(input, name)), pin = prior.pins[name]; assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); await save('input-' + name, b); return b; };
  const spheres = await load('scene-spheres.bin'), h = await loadRayTransport('glass');
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
  const source = createOpticalFocusMotion({ h, params }), legacy = h.manifest.buildRayPassWGSL(h.ray, 'focusMetadata', params);
  await save('focus-motion.wgsl', source); await save('focus-legacy-control.wgsl', legacy);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 6 } }), resources = [], own = r => { resources.push(r); return r; }, errors = [];
    let failure, closing = false; device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); }); device.pushErrorScope('validation');
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    const texture = (format, usage) => own(device.createTexture({ size: [W, H], format, usage }));
    try {
      const g0 = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 496 } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ] });
      const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'];
      const hits = formats.map(f => texture(f, GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST));
      const focus = texture('rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC), motion = texture('rgba16float', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
      const mask = texture('rgba8unorm', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC);
      const g1 = device.createBindGroupLayout({ entries: [...formats.map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'read-only' } })),
        { binding: 7, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } }] });
      const group1 = device.createBindGroup({ layout: g1, entries: [...hits.map((t, binding) => ({ binding, resource: t.createView() })), { binding: 7, resource: focus.createView() }] });
      const g2 = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba8unorm', access: 'write-only' } },
      ] });
      const group2 = device.createBindGroup({ layout: g2, entries: [{ binding: 0, resource: motion.createView() }, { binding: 1, resource: mask.createView() }] });
      const pipelines = {};
      for (const [name, code] of [['actual', source], ['legacy', legacy]]) {
        const module = device.createShaderModule({ code }); assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
        pipelines[name] = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, g1, g2] }), compute: { module, entryPoint: 'focusMetadataMain' } });
      }
      const receipts = [];
      for (const c of prior.receipts) {
        const inputHits = await Promise.all([0, 1, 2, 3, 4].map(i => load(`${c.id}-hit${i}.bin`))), uniform = await load(`${c.id}-uniform.bin`);
        uniform.writeFloatLE(3, 64 + 12); await save(`${c.id}-focus-uniform.bin`, uniform);
        for (const [i, t] of hits.entries()) device.queue.writeTexture({ texture: t }, inputHits[i], { bytesPerRow: W * (i === 0 ? 16 : 8) }, [W, H]);
        device.queue.writeTexture({ texture: motion }, inputHits[4], { bytesPerRow: W * 8 }, [W, H]);
        const group0 = device.createBindGroup({ layout: g0, entries: [{ binding: 0, resource: { buffer: buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
          { binding: 1, resource: { buffer: buffer(spheres, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST) } }] });
        const draw = async (name, withMask) => {
          device.pushErrorScope('validation');
          const encoder = device.createCommandEncoder(), p = encoder.beginComputePass();
          try { p.setPipeline(pipelines[name]); p.setBindGroup(0, group0); p.setBindGroup(1, group1); p.setBindGroup(2, group2); p.dispatchWorkgroups(W / 8, H / 8); } finally { p.end(); }
          const rb = buffer(W * H * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ); encoder.copyTextureToBuffer({ texture: focus }, { buffer: rb, bytesPerRow: W * 8 }, [W, H]);
          const maskRow = Math.ceil(W * 4 / 256) * 256;
          const mb = withMask ? buffer(maskRow * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ) : null;
          if (mb) encoder.copyTextureToBuffer({ texture: mask }, { buffer: mb, bytesPerRow: maskRow }, [W, H]);
          device.queue.submit([encoder.finish()]); const results = [];
          for (const [suffix, b] of [['focus', rb], ['mask', mb]]) if (b) {
            await b.mapAsync(GPUMapMode.READ); let raw; try { raw = Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); }
            if (suffix === 'mask') raw = Buffer.concat(Array.from({ length: H }, (_, y) => raw.subarray(y * maskRow, y * maskRow + W * 4)));
            await save(`${c.id}-${name}-${suffix}.bin`, raw); results.push(raw);
          }
          assert.equal(await device.popErrorScope(), null, 'Focus dispatch/readback validation');
          return results;
        };
        const [actual, actualMask] = await draw('actual', true), [old] = await draw('legacy', false);
        let unsafe = 0, nonzeroCoc = 0, legacyStaticCharacterErrors = 0;
        for (let i = 0; i < W * H; i++) {
          for (const offset of [0, 2]) assert.equal(actual.readUInt16LE(i * 8 + offset), old.readUInt16LE(i * 8 + offset), 'CoC/depth must be unchanged');
          const m = [0, 1, 2, 3].map(k => decodeHalf(inputHits[4].readUInt16LE(i * 8 + k * 2))), valid = m.every(Number.isFinite) && m[2] > .5;
          for (let k = 0; k < 2; k++) assert.equal(decodeHalf(actual.readUInt16LE(i * 8 + 4 + k * 2)), valid ? m[k] : 0);
          const bad = !valid || m[3] > .5; assert.equal(actualMask[i * 4], bad ? 255 : 0); unsafe += bad ? 1 : 0;
          nonzeroCoc += decodeHalf(actual.readUInt16LE(i * 8)) > 0 ? 1 : 0;
          if (c.id === 'static' && (Math.round(decodeHalf(inputHits[2].readUInt16LE(i * 8 + 4))) & 2)) {
            const newLength = Math.hypot(decodeHalf(actual.readUInt16LE(i * 8 + 4)), decodeHalf(actual.readUInt16LE(i * 8 + 6)));
            const oldLength = Math.hypot(decodeHalf(old.readUInt16LE(i * 8 + 4)), decodeHalf(old.readUInt16LE(i * 8 + 6)));
            if (newLength < .001 && oldLength > .05) legacyStaticCharacterErrors++;
          }
        }
        assert.ok(nonzeroCoc > 0); assert.equal(unsafe, c.reactive);
        if (c.id === 'static') assert.ok(legacyStaticCharacterErrors > 32);
        receipts.push({ id: c.id, unsafe, nonzeroCoc, legacyStaticCharacterErrors });
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], receipts, inputReportSha256: sha(sourceReport), sameCocDepth: true, actualVectorAndMask: true,
        errors, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual focus metadata consumes retained optical primary motion and emits local reactive mask; original CoC/depth preserved and legacy material-as-motion rejected. Not full temporal reconstruction, game routing, history dilation, native GPU or FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; for (const r of resources) try { r.destroy(); } catch (e) { cleanup.push(e); } closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Focus fixture destruction deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Focus fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
