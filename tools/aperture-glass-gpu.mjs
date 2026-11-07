import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { opticalFrameScene as scene, imageError } from './aperture-frame-reference.mjs';
import { cameraRay } from './dof-occlusion-reference.mjs';
import { createApertureGlassFixture } from './helpers/aperture-glass-fixture.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';

const W = scene.width, H = scene.height, row = Math.ceil(W * 8 / 256) * 256, stride = row * H;
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const decode = b => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(b.readUInt16LE(i * 2)));

export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const root = new URL('../docs/evidence/aperture-frame-20261107/', import.meta.url);
  const prior = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
  const input = async name => {
    const pin = prior.artifacts[name], stored = await readFile(new URL(pin.file, root));
    assert.equal(sha(stored), pin.storedSha256); const b = pin.compressed ? gunzipSync(stored) : stored;
    assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); await save('input-' + name, b); return b;
  };
  const uniform = await input('scene-uniform.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  const offsets = JSON.parse(await readFile(new URL('../docs/evidence/aperture-visibility-20261107/gpu/report.json', import.meta.url), 'utf8')).fieldOffsets;
  const set = (field, values) => values.forEach((v, i) => uniform.writeFloatLE(v, offsets[field] + i * 4));
  // Real 201km-major-radius torus, camera near its inner ceiling. Optical
  // samples straddle that ceiling; nominal precision metadata remains fixed.
  set('bodyCenterRadius', [0, -124.8, -201000, 200000.04]);
  uniform.writeFloatLE(1000, offsets.characterParams + 4);
  set('orbitalFrame', [0, 1, 0, 124.8]); set('orbitalDetail', [50, 24, 0, 0]);
  set('flags0', [1, 0, 0, 1]); uniform.writeFloatLE(1, offsets.flags1 + 8);
  uniform.writeFloatLE(100, offsets.params0); set('atmosphereParams', [0, 0, 0, 0]);
  for (const [i, values] of [[0, [-3, 0, 18, 3]], [1, [4, 2, 25, 5]], [2, [-12, 7, 40, 6]]]) {
    values.forEach((v, c) => spheres.writeFloatLE(v, (i * 16 + c) * 4));
    spheres.writeFloatLE(0, (i * 16 + 7) * 4); spheres.writeFloatLE(2, (i * 16 + 9) * 4);
  }
  await save('scene-uniform.bin', uniform); await save('scene-spheres.bin', spheres); await save('scene-boxes.bin', boxes);
  const sequence = { sampleIndex: 0, count: 4, seed: 0, enabled: true };
  const h = withApertureLensState(await loadRayTransport('glass'));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], own = r => { resources.push(r); return r; }, errors = [];
    let failure, closing = false;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); }); device.pushErrorScope('validation');
    const buffer = (data, usage) => {
      const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
      if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
    };
    try {
      const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
      const sceneBuffers = new Map([[1, buffer(spheres, usage)], [6, buffer(boxes, usage)]]);
      for (const binding of [7, 12, 16, 17]) sceneBuffers.set(binding, buffer(await input(`scene-binding${binding}.bin`), usage));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, await input('dummy-texture.bin'), { bytesPerRow: 4 }, [1, 1]);
      const fixture = await createApertureGlassFixture({ device, h, params, width: W, height: H, sceneBuffers, uniform, dummy,
        sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }), own, save });
      const readImage = async (encoder, texture, name) => {
        const rb = buffer(stride, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        encoder.copyTextureToBuffer({ texture }, { buffer: rb, bytesPerRow: row }, [W, H]);
        device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ); let result;
        try { result = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
        await save(name, result); return result;
      };
      let encoder = device.createCommandEncoder(); fixture.encodePrimary(encoder, sequence);
      const direct = await readImage(encoder, fixture.hdr, 'direct-hdr.bin');
      const state = await readImage(device.createCommandEncoder(), fixture.primary[3], 'primary-state.bin');
      const flags = await readImage(device.createCommandEncoder(), fixture.primary[2], 'primary-flags.bin');
      const rays = new Float32Array(W * H * 8); let ringPixels = 0, insideLenses = 0, outsideLenses = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const p = y * W + x, lens = [4, 6].map(c => decodeHalf(state.readUInt16LE(p * 8 + c)));
        const ray = cameraRay(x, y, lens, scene); rays.set([...ray.origin, 0, ...ray.direction, 0], p * 8);
        if ((Math.round(decodeHalf(flags.readUInt16LE(p * 8 + 4))) & 4) !== 0) {
          ringPixels++;
          const radial = Math.hypot(ray.origin[0], 201000) - 201000;
          if (Math.hypot(radial, ray.origin[1] + Math.fround(124.8)) < 125) insideLenses++; else outsideLenses++;
        }
      }
      assert.ok(ringPixels > 0 && insideLenses > 0 && outsideLenses > 0, 'Real primary glass hits must straddle the physical medium boundary');
      await save('reference-rays.bin', rays);
      encoder = device.createCommandEncoder(); fixture.encodeGlass(encoder, { sequence });
      const actual = await readImage(encoder, fixture.target, 'actual-hdr.bin');
      const rb = buffer(fixture.recordBytes, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      encoder = device.createCommandEncoder(); encoder.copyBufferToBuffer(fixture.recordBuffer, 0, rb, 0, fixture.recordBytes);
      device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ); let records;
      try { records = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
      await save('actual-records.bin', records);
      let refractedPixels = 0, transmittedPixels = 0, threeLegPixels = 0;
      for (let p = 0; p < W * H; p++) {
        const base = p * 1104; if (records.readFloatLE(base) < .5) continue;
        assert.equal(records.readFloatLE(base + 4), 3); threeLegPixels++;
        const direction = [0, 1, 2].map(c => records.readFloatLE(base + 48 + 16 + c * 4));
        if (Math.hypot(...direction.map((v, c) => v - rays[p * 8 + 4 + c])) > 1e-5) refractedPixels++;
        const weight = records.readFloatLE(base + 48 + 148), scale = records.readFloatLE(base + 48 + 152);
        const color = [0, 1, 2].map(c => records.readFloatLE(base + 528 + 16 + 160 + c * 4));
        assert.ok(direction.every(Number.isFinite) && color.every(Number.isFinite));
        if (weight * scale * Math.max(...color) > .001) transmittedPixels++;
      }
      assert.ok(refractedPixels > 0 && transmittedPixels > 0 && threeLegPixels > 0);
      encoder = device.createCommandEncoder(); fixture.encodeGlass(encoder, { name: 'wrong', sequence });
      const wrong = await readImage(encoder, fixture.target, 'wrong-hdr.bin');
      encoder = device.createCommandEncoder(); fixture.encodeGlass(encoder, { name: 'reference', sequence, rays });
      const reference = await readImage(encoder, fixture.target, 'reference-hdr.bin');
      const parity = imageError(decode(actual), decode(reference)), wrongError = imageError(decode(wrong), decode(reference));
      const contribution = imageError(decode(actual), decode(direct));
      assert.ok(parity.maximum <= .004, JSON.stringify(parity)); assert.ok(wrongError.maximum > .004 && contribution.maximum > .01);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], sequence, ringPixels, insideLenses, outsideLenses, refractedPixels,
        transmittedPixels, threeLegPixels, parity, wrongError, contribution, stageCount: 5, recordBytesPerPixel: 1104,
        compileMs: fixture.compileMs, errors, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Real world-enabled orbital-tube primary glass and five-stage stored-lens transport, independent CPU camera rays with nominal precision anchors unchanged. No complete bokeh, planetary appearance, native GPU or FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; for (const r of resources) try { r.destroy(); } catch (error) { cleanup.push(error); }
      closing = true; let destroyed = false, timer;
      try { device.destroy(); destroyed = true; } catch (error) { cleanup.push(error); }
      if (destroyed) try { await Promise.race([device.lost, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Glass fixture destruction deadline')), 2000);
      })]); } catch (error) { cleanup.push(error); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Glass fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report)); return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
