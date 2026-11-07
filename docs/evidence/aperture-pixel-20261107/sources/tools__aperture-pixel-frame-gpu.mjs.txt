import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { createAperturePixelFixture } from './helpers/aperture-pixel-fixture.mjs';
import { createWebGPUApertureIntegrationOwner } from '../rhi/webgpu-aperture-integration-owner.mjs';
import { sampleAperturePixel } from '../engine/render/aperture-pixel-samples.mjs';
import { opticalFrameScene as scene, imageError } from './aperture-frame-reference.mjs';
import { cameraRay } from './dof-occlusion-reference.mjs';

const W = scene.width, H = scene.height, row = Math.ceil(W * 8 / 256) * 256, stride = row * H;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const decode = bytes => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(bytes.readUInt16LE(i * 2)));
function preview(values) {
  const png = new PNG({ width: W, height: H });
  for (let p = 0; p < W * H; p++) {
    for (let c = 0; c < 3; c++) {
      const v = Math.max(0, values[p * 4 + c]), mapped = v / (1 + v);
      png.data[p * 4 + c] = Math.round(255 * (mapped <= .0031308 ? 12.92 * mapped : 1.055 * mapped ** (1 / 2.4) - .055));
    }
    png.data[p * 4 + 3] = 255;
  }
  return PNG.sync.write(png);
}
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const root = new URL('../docs/evidence/aperture-frame-20261107/', import.meta.url);
  const priorIndex = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
  const input = async name => {
    const pin = priorIndex.artifacts[name], stored = await readFile(new URL(pin.file, root));
    assert.equal(sha(stored), pin.storedSha256); const b = pin.compressed ? gunzipSync(stored) : stored;
    assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); await save('input-' + name, b); return b;
  };
  const uniform = await input('scene-uniform.bin'), sphereData = await input('scene-spheres.bin'), boxData = await input('scene-boxes.bin');
  assert.deepEqual(JSON.parse((await input('scene.json')).toString()), scene);
  const referenceBytes = await input('reference256-mean-f64.bin');
  const reference = Float64Array.from({ length: W * H * 4 }, (_, i) => referenceBytes.readDoubleLE(i * 8));
  const h = await loadRayTransport('glass');
  const ordinary = h.manifest.buildDirectTransportWGSL(h.ray, params);
  // Reusing the previous finite reference is valid only for the exact same
  // canonical shading graph and scene, not merely a matching scene name.
  const normalize = s => s.replaceAll('\r\n', '\n');
  for (const [file, source] of Object.entries(ordinary.files)) {
    const saved = (await input('reference-' + file + '.wgsl')).toString();
    const canonical = saved.replace('@group(3) @binding(0) var<storage, read> qaFrameDirections: array<vec4f>;\n', '')
      .replace('let rd = qaFrameDirections[u32(pixel.y) * u32(uResolution().x) + u32(pixel.x)].xyz;', 'let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);');
    assert.equal(normalize(canonical), normalize(source), 'Canonical shading changed; rebuild finite reference');
  }
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], own = r => { resources.push(r); return r; }, errors = [];
    let owner, failure, closing = false;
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
      for (const binding of [7, 12, 16, 17]) sceneBuffers.set(binding, buffer(await input(`scene-binding${binding}.bin`), storage));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, await input('dummy-texture.bin'), { bytesPerRow: 4 }, [1, 1]);
      const fixture = await createAperturePixelFixture({ device, h, params, width: W, height: H, sceneBuffers, sceneUniform: uniform,
        dummy, sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }), own, save });
      const makeHdr = () => own(device.createTexture({ size: [W, H], format: 'rgba16float', usage:
        GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }));
      const original = makeHdr(), target = makeHdr();
      const sharp = await input('sharp-hdr.bin'); device.queue.writeTexture({ texture: original }, sharp, { bytesPerRow: W * 8 }, [W, H]);
      owner = createWebGPUApertureIntegrationOwner({ device, capacity: [W, H], maxSamplesPerTile: 16, maxPacketsPerFrame: 32,
        maxRetainedBytes: 1024 ** 2, shaderFactories: { accumulate: h.ray.createRayApertureAccumulateWGSL, resolve: h.ray.createRayApertureResolveWGSL } });
      await owner.prepare({ enabled: true });
      const results = [], images = new Map();
      for (const [generation, count] of [4, 16].entries()) for (const referenceMode of [false, true]) {
        const encoder = device.createCommandEncoder(), rb = buffer(stride * (referenceMode ? count : 1), GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        if (!referenceMode) owner.beginFrame({ encoder, generation });
        const tile = referenceMode ? null : owner.beginTile({ enabled: true, key: 'mono', original, target, demand: fixture.demand,
          viewRect: [0, 0, W, H], inputRect: [0, 0, W, H], outputRect: [0, 0, W, H], sampleCount: count });
        for (let sampleIndex = 0; sampleIndex < count; sampleIndex++) {
          let rays;
          if (referenceMode) {
            rays = new Float32Array(W * H * 8);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
              const lens = sampleAperturePixel({ pixel: [x, y], sampleIndex, count, seed: 0 });
              const ray = cameraRay(x, y, lens, scene), offset = (y * W + x) * 8;
              rays.set([...ray.origin, 0, ...ray.direction, 0], offset);
            }
          }
          fixture.encode(encoder, { sampleIndex, count, seed: 0, reference: referenceMode, rays });
          if (referenceMode) encoder.copyTextureToBuffer({ texture: fixture.hdr }, { buffer: rb, bytesPerRow: row, offset: sampleIndex * stride }, [W, H]);
          else owner.accumulate({ tile, sample: fixture.hdr, sampleIndex });
        }
        if (!referenceMode) {
          owner.resolveTile(tile); owner.sealFrame();
          encoder.copyTextureToBuffer({ texture: target }, { buffer: rb, bytesPerRow: row }, [W, H]);
        }
        device.queue.submit([encoder.finish()]); if (!referenceMode) owner.afterSubmit();
        await rb.mapAsync(GPUMapMode.READ); let raw;
        try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
        const name = (referenceMode ? 'cpu' : 'pixel') + count, values = new Float64Array(W * H * 4);
        if (referenceMode) for (let s = 0; s < count; s++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++)
          values[(y * W + x) * 4 + c] += decodeHalf(raw.readUInt16LE(s * stride + y * row + x * 8 + c * 2)) / count;
        else values.set(decode(raw));
        assert.ok(values.every(Number.isFinite)); images.set(name, values);
        await save(name + '-raw.bin', raw); await save(name + '-mean-f64.bin', values); await save(name + '.png', preview(values));
        results.push({ name, errorToFinite256: imageError(values, reference) });
      }
      const parity = [4, 16].map(count => ({ count, error: imageError(images.get('pixel' + count), images.get('cpu' + count)) }));
      for (const entry of parity) assert.ok(entry.error.maximum <= .004, `CPU origin/direction radiance parity failed: ${JSON.stringify(entry)}`);
      await owner.dispose(); assert.equal(owner.getStatus().retainedBytes, 0);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], results, parity, compileMs: fixture.compileMs, errors,
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Pixel-stratified fresh visibility and Direct; CPU origin/direction and F64 mean reference. Static Lab only, reused exact-scene finite256 baseline, no denoising/history/ordinary/native/FPS.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = [];
      try { if (owner?.getStatus().frameOpen) owner.discardFrame(); } catch (error) { cleanup.push(error); }
      try { await owner?.dispose(); } catch (error) { cleanup.push(error); }
      for (const resource of resources) try { resource.destroy(); } catch (error) { cleanup.push(error); }
      closing = true; let destroyed = false, timer;
      try { device.destroy(); destroyed = true; } catch (error) { cleanup.push(error); }
      if (destroyed) try { await Promise.race([device.lost, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Pixel fixture destruction deadline')), 2000);
      })]); } catch (error) { cleanup.push(error); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Pixel fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report)); return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
