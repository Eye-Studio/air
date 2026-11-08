import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createWebGPUOpticalPresentation } from '../rhi/webgpu-optical-presentation.mjs';
import { withRayPrimaryGBuffer } from '../shaders/webgpu/ray-primary-gbuffer.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 32, H = 16, N = W * H, sha = b => createHash('sha256').update(b).digest('hex');
/** Controlled output plumbing only: no ordinary renderer, history or image-quality admission. */
export async function run([dawn, output]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  await save('tool-source.mjs.txt', await readFile(new URL(import.meta.url)));
  await save('presentation-owner-source.mjs.txt', await readFile(new URL('../rhi/webgpu-optical-presentation.mjs', import.meta.url)));
  await save('presentation-shader-source.mjs.txt', await readFile(new URL('../shaders/webgpu/optical-presentation.mjs', import.meta.url)));
  const root = new URL('../docs/evidence/optical-line-direct-20261108/', import.meta.url);
  const indexBytes = await readFile(new URL('index.json', root)), index = JSON.parse(indexBytes); await save('input-index.json', indexBytes);
  const input = async name => {
    const p = index.artifacts[name]; assert.ok(p, name); const url = new URL(p.file, root); assert.ok(url.href.startsWith(new URL('../', root).href));
    const stored = await readFile(url); assert.equal(stored.length, p.storedBytes); assert.equal(sha(stored), p.storedSha256);
    const b = p.compressed ? gunzipSync(stored) : stored; assert.equal(b.length, p.bytes); assert.equal(sha(b), p.sha256);
    await save('input-' + name, b); return b;
  };
  const uniform = await input('scene-uniform.bin'); assert.equal(uniform.length, 512);
  for (const [word, value] of [[21, 2], [22, 0], [25, 0], [26, 0], [35, 0], [43, 0], [54, 0], [55, 0], [75, 0], [79, 0], [107, 0]]) uniform.writeFloatLE(value, word * 4);
  await save('scene-uniform.bin', uniform);
  const primaryBytes = await Promise.all([0, 1, 2, 3].map(i => input(`primary-hit${i}.bin`)));
  // Deliberately unrelated material RG must never become optical velocity.
  const material = Buffer.from(primaryBytes[2]);
  for (let p = 0; p < N; p++) { material.writeUInt16LE(0x7e11, p * 8); material.writeUInt16LE(0x7e11, p * 8 + 2); }
  primaryBytes[2] = material; await save('material-poison.bin', material);
  const hdrBytes = await input('actual-hdr.bin'); assert.equal(hdrBytes.length, N * 8);
  const motionBytes = Buffer.alloc(N * 8), patterns = [
    [0x3c00, 0xc000, 0x3c00, 0], [0x4200, 0x4400, 0, 0],
    [0x4500, 0xc600, 0x3c00, 0x3c00], [0x7e11, 0x3c00, 0x3c00, 0],
    [0x3800, 0xb400, 0x3c00, 0], [0, 0, 0x7e11, 0],
  ];
  for (let p = 0; p < N; p++) patterns[p % patterns.length].forEach((v, c) => motionBytes.writeUInt16LE(v, p * 8 + c * 2));
  await save('motion.bin', motionBytes);
  const sceneData = new Map([[0, uniform], [12, await input('lamps.bin')]]);
  for (const [b, name] of [[1, 'input-scene-spheres.bin'], [6, 'input-scene-boxes.bin'], [7, 'input-pose0-packet.bin'],
    [16, 'input-input-scene-binding16.bin'], [17, 'input-input-scene-binding17.bin']]) sceneData.set(b, await input(name));
  const h = withRayPrimaryGBuffer(await loadRayTransport('glass')), params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
    cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'outputResolved', params); await save('canonical.wgsl', canonical);
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], errors = [], own = r => (resources.push(r), r); let owner, failure, closing = false;
    const listener = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', listener);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    const texture = (format, bytes) => { const t = own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
      if (bytes) { assert.equal(bytes.length, N * (format === 'rgba32float' ? 16 : 8)); device.queue.writeTexture({ texture: t }, bytes, { bytesPerRow: W * (format === 'rgba32float' ? 16 : 8) }, [W, H]); } return t; };
    try {
      device.pushErrorScope('validation');
      const buffers = new Map([...sceneData].map(([b, data]) => [b, buffer(data, GPUBufferUsage.COPY_DST | (b === 0 ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE))]));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(buffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } } : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const sceneGroup = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
        resource: buffers.has(binding) ? { buffer: buffers.get(binding) } : binding === 2 ? sampler : dummy.createView() })) });
      const primary = primaryBytes.map((b, i) => texture(i === 0 ? 'rgba32float' : 'rgba16float', b));
      const radiance = texture('rgba16float', hdrBytes), motion = texture('rgba16float', motionBytes);
      const scene = texture('rgba16float'), focus = texture('rgba16float'), refScene = texture('rgba16float'), refFocus = texture('rgba16float');
      const poison = Buffer.alloc(N * 8); for (let i = 0; i < N * 4; i++) poison.writeUInt16LE(0x7e11, i * 2);
      for (const t of [scene, focus, refScene, refFocus]) device.queue.writeTexture({ texture: t }, poison, { bytesPerRow: W * 8 }, [W, H]);
      let ownerModules = 0, ownerPipelines = 0;
      const ownerDevice = { lost: device.lost,
        createShaderModule(...args) { ownerModules++; return device.createShaderModule(...args); },
        createComputePipelineAsync(...args) { ownerPipelines++; return device.createComputePipelineAsync(...args); } };
      for (const fn of ['createBindGroupLayout', 'createPipelineLayout', 'createBindGroup']) ownerDevice[fn] = device[fn].bind(device);
      owner = createWebGPUOpticalPresentation({ device: ownerDevice, h, params, sceneLayout: g0, saveSource: (name, code) => save(name + '.wgsl', code) });
      assert.equal(await owner.prepare(), false); assert.equal(ownerModules, 0); assert.equal(ownerPipelines, 0);
      const started = performance.now(); assert.equal(await owner.prepare({ enabled: true }), true); const ownerCompileMs = performance.now() - started;
      const args = { sceneGroup, primary, radiance, motion, scene, focus, primaryOwner: 'ray-aperture', lateRaster: false, eyeOffsetX: 0, postDof: false, postTemporal: false };
      const noPass = { beginComputePass() { throw Error('Invalid input reached GPU encoding'); } };
      let rejectedControls = 0;
      for (const bad of [{ scene: radiance }, { primary: [primary[0], primary[0], primary[2], primary[3]] },
        { postDof: true }, { postTemporal: true }, { lateRaster: true }, { eyeOffsetX: 1 }, { primaryOwner: 'raster' }]) {
        assert.throws(() => owner.encode({ ...args, ...bad, encoder: noPass }), /alias|ownership/); rejectedControls++;
      }
      const io = device.createBindGroupLayout({ entries: [0, 1, 2, 3, 5, 6, 7].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE,
        storageTexture: { format: binding === 0 ? 'rgba32float' : 'rgba16float', access: binding >= 6 ? 'write-only' : 'read-only' } })) });
      const canonicalStart = performance.now(), module = device.createShaderModule({ code: canonical });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, io] }), compute: { module, entryPoint: 'outputMain' } });
      const canonicalCompileMs = performance.now() - canonicalStart;
      const refGroup = device.createBindGroup({ layout: io, entries: [0, 1, 2, 3, 5, 6, 7].map((binding, i) => ({ binding,
        resource: [...primary, radiance, refScene, refFocus][i].createView() })) });
      const canonicalEncode = encoder => { const p = encoder.beginComputePass(); p.setPipeline(pipeline); p.setBindGroup(0, sceneGroup); p.setBindGroup(1, refGroup); p.dispatchWorkgroups(4, 2); p.end(); };
      async function read(encoder, items, prefix) {
        const rows = items.map(([name, t]) => { const b = buffer(N * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: W * 8 }, [W, H]); return { name, b }; });
        device.queue.submit([encoder.finish()]); const result = {};
        for (const { name, b } of rows) { await b.mapAsync(GPUMapMode.READ); try { result[name] = Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); }
          await save(prefix + '-' + name + '.bin', result[name]); } return result;
      }
      const encoder = device.createCommandEncoder(); owner.encode({ ...args, encoder }); canonicalEncode(encoder);
      const result = await read(encoder, [['scene', scene], ['focus', focus], ['canonical', refScene], ['radiance', radiance], ['motion', motion]], 'actual');
      assert.deepEqual(result.radiance, hdrBytes); assert.deepEqual(result.motion, motionBytes);
      let maxRgbError = 0, maxDepthError = 0;
      for (let p = 0; p < N; p++) {
        const values = Array.from({ length: 4 }, (_, c) => decodeHalf(result.focus.readUInt16LE(p * 8 + c * 2)));
        const vector = patterns[p % patterns.length].map(decodeHalf);
        const valid = vector.every(v => Number.isFinite(v) && Math.abs(v) <= 65504) && vector[2] > .5 && vector[3] <= .5;
        const t = primaryBytes[0].readFloatLE(p * 16 + 12), expectedDepth = Math.log2(Math.min(t > 0 ? t : 1e6, 1e12) + 1);
        assert.equal(values[0], 0); assert.ok(values.every(Number.isFinite));
        const depthError = Math.abs(values[1] - expectedDepth); maxDepthError = Math.max(maxDepthError, depthError);
        assert.ok(depthError <= Math.max(.001, Math.abs(expectedDepth) / 1024));
        assert.equal(values[2], valid ? vector[0] : 0); assert.equal(values[3], valid ? vector[1] : 0);
        assert.equal(result.scene.readUInt16LE(p * 8 + 6), 0, 'No second temporal accumulation eligibility');
        for (let c = 0; c < 3; c++) { const a = decodeHalf(result.scene.readUInt16LE(p * 8 + c * 2)), b = decodeHalf(result.canonical.readUInt16LE(p * 8 + c * 2));
          assert.ok(Number.isFinite(a) && Number.isFinite(b)); const error = Math.abs(a - b); maxRgbError = Math.max(maxRgbError, error); assert.ok(error <= .001 + .001 * Math.abs(b)); }
      }
      owner.dispose(); assert.equal(owner.getStatus().ownedBytes, 0);
      const after = device.createCommandEncoder(); canonicalEncode(after);
      const check = await read(after, [['scene', refScene], ['borrowed-scene', scene], ['borrowed-focus', focus], ['borrowed-motion', motion]], 'after-dispose');
      assert.deepEqual(check.scene, result.canonical); assert.deepEqual(check['borrowed-scene'], result.scene);
      assert.deepEqual(check['borrowed-focus'], result.focus); assert.deepEqual(check['borrowed-motion'], motionBytes);
      await device.queue.onSubmittedWorkDone(); assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, width: W, height: H, exposure: 2, rejectedControls, ownerModules, ownerPipelines,
        ownerCompileMs, canonicalCompileMs, maxRgbError, maxDepthError, checkedFocusPixels: N, errors, pins,
        qualityAccepted: false, ordinaryAccepted: false, performanceAccepted: false,
        scope: 'Controlled dry mono presentation RGB parity and explicit optical focus motion; no full graph/browser/history/image/FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; try { owner?.dispose(); } catch (e) { cleanup.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      for (const resource of resources.reverse()) try { resource.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; try { device.destroy(); } catch (e) { cleanup.push(e); }
      try { device.removeEventListener('uncapturederror', listener); } catch (e) { cleanup.push(e); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Presentation cleanup failed');
    }
  });
  await save('report.json', JSON.stringify(report, null, 2)); return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
