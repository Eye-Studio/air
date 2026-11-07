import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { buildApertureSamples } from '../engine/render/aperture-samples.mjs';
import { createWebGPUApertureIntegrationOwner } from '../rhi/webgpu-aperture-integration-owner.mjs';
import { createWebGPUDofOwner } from '../rhi/webgpu-dof-owner.mjs';
import { createApertureFrameFixture } from './helpers/aperture-frame-fixture.mjs';
import { opticalFrameScene as scene, cpuLensDirections, referenceLensPoints, geometricHit, imageError } from './aperture-frame-reference.mjs';

const W = scene.width, H = scene.height, row = Math.ceil(W * 8 / 256) * 256, imageBytes = row * H;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const sha = b => createHash('sha256').update(b).digest('hex');
const decode = bytes => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(bytes.readUInt16LE(i * 2)));
function meanFrames(bytes, count) {
  const out = new Float64Array(W * H * 4);
  for (let sample = 0; sample < count; sample++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    for (let c = 0; c < 4; c++) out[(y * W + x) * 4 + c] += decodeHalf(bytes.readUInt16LE(sample * imageBytes + y * row + x * 8 + c * 2)) / count;
  return out;
}
function preview(values) {
  const png = new PNG({ width: W, height: H });
  for (let i = 0; i < W * H; i++) {
    for (let c = 0; c < 3; c++) {
      const v = Math.max(0, values[i * 4 + c]), mapped = v / (1 + v);
      const encoded = mapped <= .0031308 ? 12.92 * mapped : 1.055 * mapped ** (1 / 2.4) - .055;
      png.data[i * 4 + c] = Math.round(encoded * 255);
    }
    png.data[i * 4 + 3] = 255;
  }
  return PNG.sync.write(png);
}

export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const base = new URL('../docs/evidence/aperture-direct-20261107/gpu/', import.meta.url);
  const retainedReport = JSON.parse(await readFile(new URL('report.json', base), 'utf8'));
  const retained = async file => {
    const bytes = await readFile(new URL(file, base)), pin = retainedReport.pins[file];
    assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
  };
  const visibilityReport = JSON.parse(await readFile(new URL('../docs/evidence/aperture-visibility-20261107/gpu/report.json', import.meta.url), 'utf8'));
  const fields = visibilityReport.fieldOffsets, uniform = await retained('lighting-uniform.bin');
  const set = (data, name, values) => values.forEach((v, i) => data.writeFloatLE(v, fields[name] + i * 4));
  set(uniform, 'resolutionEyeTime', [W, H, 0, 0]);
  set(uniform, 'camAnglesApertureFocus', [0, 0, scene.apertureDiameter, scene.focusDistance]);
  set(uniform, 'params0', [0, 0, 0, scene.spheres.length]); set(uniform, 'lightColor', [1, 1, 1, 1]);
  set(uniform, 'playerLightPosIntensity', [-1, 2, -.5, 3]);
  const sphereData = new Float32Array(32 * 16);
  scene.spheres.forEach((s, i) => sphereData.set([...s.center, s.radius, ...s.color, 0, .8, 0, 0, 0], i * 16));
  const boxData = new Float32Array([0, -.6, 4, 6, 1, 0, 0, .05, 0, 1, 0, 6, 0, 0, 1, 0, .48, .36, .18, .8, 0, 0, 0, 0]);
  await save('scene-uniform.bin', uniform); await save('scene-spheres.bin', sphereData); await save('scene-boxes.bin', boxData);
  await save('scene.json', JSON.stringify(scene, null, 2));
  const h = await loadRayTransport('glass'), api = await import(pathToFileURL(modulePath).href);
  Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], own = r => { resources.push(r); return r; }, errors = [];
    let owner, splitOwner, primaryFailure, closing = false;
    device.addEventListener('uncapturederror', event => errors.push(String(event.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(`Device lost: ${info.message}`); });
    device.pushErrorScope('validation');
    const buffer = (data, usage) => {
      const r = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
      if (typeof data !== 'number') device.queue.writeBuffer(r, 0, data); return r;
    };
    try {
      const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
      const sceneBuffers = new Map([[1, buffer(sphereData, storage)], [6, buffer(boxData, storage)]]);
      for (const binding of [7, 12, 16, 17]) {
        const data = await retained(`scene-binding${binding}.bin`); await save(`scene-binding${binding}.bin`, data);
        sceneBuffers.set(binding, buffer(data, storage));
      }
      const dummyData = await retained('dummy-texture.bin'); await save('dummy-texture.bin', dummyData);
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, dummyData, { bytesPerRow: 4 }, [1, 1]);
      const fixture = await createApertureFrameFixture({ device, h, params, width: W, height: H, sceneBuffers,
        sceneUniform: uniform, dummy, sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }), own, save });
      const makeHdr = () => own(device.createTexture({ size: [W, H], format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }));
      const sharp = makeHdr(), target = makeHdr();
      const sharpDepth = own(device.createTexture({ size: [W, H], format: 'rgba32float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }));
      const read = async (encoder, texture, stride = 8) => {
        const pitch = Math.ceil(W * stride / 256) * 256;
        const rb = buffer(pitch * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        encoder.copyTextureToBuffer({ texture }, { buffer: rb, bytesPerRow: pitch }, [W, H]);
        device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ);
        try {
          const mapped = rb.getMappedRange();
          return Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.from(new Uint8Array(mapped, y * pitch, W * stride))));
        }
        finally { rb.unmap(); }
      };
      let encoder = device.createCommandEncoder(); fixture.encode(encoder, { lens: [0, 0] });
      encoder.copyTextureToTexture({ texture: fixture.hdr }, { texture: sharp }, [W, H]);
      encoder.copyTextureToTexture({ texture: fixture.primary[0] }, { texture: sharpDepth }, [W, H]);
      const sharpBytes = await read(encoder, sharp); await save('sharp-hdr.bin', sharpBytes); await save('sharp.png', preview(decode(sharpBytes)));
      await save('sharp-depth.bin', await read(device.createCommandEncoder(), sharpDepth, 16));
      owner = createWebGPUApertureIntegrationOwner({ device, capacity: [W, H], maxSamplesPerTile: 256,
        maxPacketsPerFrame: 512, maxRetainedBytes: 2 * 1024 ** 2,
        shaderFactories: { accumulate: h.ray.createRayApertureAccumulateWGSL, resolve: h.ray.createRayApertureResolveWGSL } });
      await owner.prepare({ enabled: true });
      const images = {}, runs = [], samples16 = buildApertureSamples({ count: 16 }).map(s => s.lens);
      async function candidate(count, generation) {
        const points = buildApertureSamples({ count }).map(s => s.lens), start = performance.now();
        encoder = device.createCommandEncoder(); owner.beginFrame({ encoder, generation });
        const tile = owner.beginTile({ enabled: true, key: 'whole-view', original: sharp, target, demand: fixture.demand,
          viewRect: [0, 0, W, H], inputRect: [0, 0, W, H], outputRect: [0, 0, W, H], sampleCount: count });
        points.forEach((lens, sampleIndex) => { fixture.encode(encoder, { lens }); owner.accumulate({ tile, sample: fixture.hdr, sampleIndex }); });
        owner.resolveTile(tile); owner.sealFrame();
        device.queue.submit([encoder.finish()]); owner.afterSubmit();
        const bytes = await read(device.createCommandEncoder(), target), name = `sampled${count}`;
        images[name] = decode(bytes); await save(name + '-hdr.bin', bytes); await save(name + '.png', preview(images[name]));
        runs.push({ name, count, wallMsIncludingEncodeSubmitAndReadback: performance.now() - start });
      }
      async function reference(name, points) {
        const start = performance.now(), rb = buffer(imageBytes * points.length, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        encoder = device.createCommandEncoder();
        for (const [i, lens] of points.entries()) {
          const frame = Buffer.from(uniform);
          set(frame, 'camPosFov', [lens[0] * scene.apertureDiameter / 2, lens[1] * scene.apertureDiameter / 2, 0, 60]);
          fixture.encode(encoder, { lens, reference: true, directions: cpuLensDirections(lens), uniform: frame });
          encoder.copyTextureToBuffer({ texture: fixture.hdr }, { buffer: rb, bytesPerRow: row, offset: i * imageBytes }, [W, H]);
        }
        device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ);
        let raw; try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
        images[name] = meanFrames(raw, points.length);
        await save(name + '-sample-hdr.bin', raw); await save(name + '-mean-f64.bin', images[name]); await save(name + '.png', preview(images[name]));
        await save(name + '-lens.json', JSON.stringify(points));
        runs.push({ name, count: points.length, wallMsIncludingEncodeSubmitAndReadback: performance.now() - start });
      }
      await candidate(16, 1); await candidate(64, 2);
      await reference('reference16', samples16); await reference('reference256', referenceLensPoints(256));
      const splitFactories = { prefilter: h.ray.createRayDofCoherentPrefilterWGSL, reduce: h.ray.createRayDofCoherentReduceWGSL,
        gather: h.ray.createRayDofSplitGatherWGSL, coarseGather: h.ray.createRayDofSplitCoarseGatherWGSL,
        reconstruct: h.ray.createRayDofSplitReconstructWGSL, composite: h.ray.createRayDofCompositeWGSL };
      for (const [name, factory] of Object.entries(splitFactories)) await save(`split-${name}.wgsl`, factory());
      splitOwner = createWebGPUDofOwner({ device, shaderFactories: splitFactories, coherent: true, split: true });
      await splitOwner.prepare({ enabled: true });
      const splitStart = performance.now(); encoder = device.createCommandEncoder(); splitOwner.beginFrame();
      assert.equal(splitOwner.encodeView({ enabled: true, key: 'mono', encoder, depth: sharpDepth, color: sharp, target,
        inputRect: [0, 0, W, H], mode: 3, apertureDiameter: scene.apertureDiameter,
        focusDistance: scene.focusDistance, fovScale: scene.fovScale }), true);
      device.queue.submit([encoder.finish()]); splitOwner.afterSubmit();
      const splitBytes = await read(device.createCommandEncoder(), target); images.split = decode(splitBytes);
      await save('split-hdr.bin', splitBytes); await save('split.png', preview(images.split));
      runs.push({ name: 'split', count: 1, wallMsIncludingEncodeSubmitAndReadback: performance.now() - splitStart });
      const sameSample = imageError(images.sampled16, images.reference16);
      const convergence16 = imageError(images.sampled16, images.reference256), convergence64 = imageError(images.sampled64, images.reference256);
      const splitError = imageError(images.split, images.reference256);
      // Compare independent accumulation with F16 storage quantization, not a loose image-quality waiver.
      assert.ok(sameSample.maximum <= .004, `Sampled/CPU-ray parity failed: ${JSON.stringify(sameSample)}`);
      let geometryWitnesses = 0, geometryMismatches = 0;
      const lens = samples16[0]; encoder = device.createCommandEncoder(); fixture.encode(encoder, { lens });
      const hit2 = await read(encoder, fixture.primary[2]);
      const hit0 = await read(device.createCommandEncoder(), fixture.primary[0], 16);
      await save('geometry-hit0.bin', hit0); await save('geometry-hit2.bin', hit2);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const id = decodeHalf(hit2.readUInt16LE((y * W + x) * 8 + 6)), oracle = geometricHit(x, y, lens), expected = oracle.object;
        const distance = hit0.readFloatLE((y * W + x) * 16 + 12);
        assert.ok(Math.abs(distance - oracle.distance) < .001 + .001 * Math.abs(oracle.distance), `Geometric distance ${x},${y}`);
        if (expected >= 0 && expected < scene.spheres.length) { geometryWitnesses++; if (id !== expected) geometryMismatches++; }
        else if (id >= 0) geometryMismatches++;
      }
      assert.ok(geometryWitnesses > 100); assert.equal(geometryMismatches, 0);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      await owner.dispose(); assert.equal(owner.getStatus().retainedBytes, 0);
      await splitOwner.dispose(); assert.equal(splitOwner.getStatus().retainedBytes, 0);
      return { executionPassed: true, sameSample, convergence16, convergence64, splitError, geometryWitnesses, geometryMismatches,
        compileMs: fixture.compileMs, runs, params, size: [W, H], adapter: adapter.info.description,
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Fresh sphere/finite-floor visibility and five-stage Direct, frame-local optical integration. Independent CPU rays and F64 HDR average. No atmosphere, indirect, reflections, character, wet or late-raster transport; wall times are not GPU or FPS.' };
    } catch (error) { primaryFailure = error; throw error; }
    finally {
      const cleanupErrors = [];
      for (const current of [owner, splitOwner]) {
        try { if (current?.getStatus().frameOpen) current.discardFrame(); } catch (error) { cleanupErrors.push(error); }
        try { await current?.dispose(); } catch (error) { cleanupErrors.push(error); }
      }
      for (const resource of resources) try { resource.destroy(); } catch (error) { cleanupErrors.push(error); }
      closing = true; let destroyed = false, timer;
      try { device.destroy(); destroyed = true; } catch (error) { cleanupErrors.push(error); }
      if (destroyed) try {
        await Promise.race([device.lost, new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Optical fixture device destruction deadline')), 2000);
        })]);
      } catch (error) { cleanupErrors.push(error); } finally { clearTimeout(timer); }
      if (cleanupErrors.length) throw new AggregateError(primaryFailure ? [primaryFailure, ...cleanupErrors] : cleanupErrors,
        'Optical fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report)); return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
