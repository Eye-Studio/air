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
import { createAperturePixelFixture } from './helpers/aperture-pixel-fixture.mjs';
import { createApertureSpecularFixture } from './helpers/aperture-specular-fixture.mjs';
import { createApertureGlossyFixture } from './helpers/aperture-glossy-fixture.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { planApertureLensState } from '../engine/render/aperture-lens-state-plan.mjs';

const W = scene.width, H = scene.height, row = Math.ceil(W * 8 / 256) * 256, stride = row * H;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const decode = b => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(b.readUInt16LE(i * 2)));

export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const plan = planApertureLensState({ sourceSize: [W, H], viewRect: [0, 0, W, H], primaryOwner: 'ray-aperture',
    lateRaster: false, primaryGeneration: 0, enabled: true, sampleIndex: 0, count: 4, seed: 0 });
  await save('plan.json', JSON.stringify(plan, null, 2));
  const root = new URL('../docs/evidence/aperture-frame-20261107/', import.meta.url);
  const prior = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
  const input = async name => {
    const pin = prior.artifacts[name], stored = await readFile(new URL(pin.file, root));
    assert.equal(sha(stored), pin.storedSha256); const b = pin.compressed ? gunzipSync(stored) : stored;
    assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); await save('input-' + name, b); return b;
  };
  const uniform = await input('scene-uniform.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  const offsets = JSON.parse(await readFile(new URL('../docs/evidence/aperture-visibility-20261107/gpu/report.json', import.meta.url), 'utf8')).fieldOffsets;
  uniform.writeFloatLE(1, offsets.flags0 + 12); uniform.writeFloatLE(1, offsets.flags1 + 4); uniform.writeFloatLE(1, offsets.flags1 + 8);
  uniform.writeFloatLE(30, offsets.params0);
  spheres.writeFloatLE(.92, 7 * 4); spheres.writeFloatLE(.46, 8 * 4); spheres.writeFloatLE(2, (2 * 16 + 9) * 4);
  boxes.writeFloatLE(.75, 15 * 4); boxes.writeFloatLE(.46, 19 * 4);
  await save('scene-uniform.bin', uniform); await save('scene-spheres.bin', spheres); await save('scene-boxes.bin', boxes);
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
      const args = { device, h, params, width: W, height: H, sceneBuffers, uniform, dummy,
        sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }), own };
      const primary = await createAperturePixelFixture({ ...args, sceneUniform: uniform, save: (name, b) => save('primary-' + name, b) });
      const specular = await createApertureSpecularFixture({ ...args, save: (name, b) => save('input-' + name, b) });
      const glossy = await createApertureGlossyFixture({ ...args, save });
      const target = own(device.createTexture({ size: [W, H], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
      const glossyTarget = own(device.createTexture({ size: [W, H], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
      async function readPair(encoder, hdr, name) {
        const rb = buffer(stride * 2, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        encoder.copyTextureToBuffer({ texture: hdr }, { buffer: rb, bytesPerRow: row }, [W, H]);
        encoder.copyTextureToBuffer({ texture: primary.primary[3] }, { buffer: rb, bytesPerRow: row, offset: stride }, [W, H]);
        device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ); let raw;
        try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
        const result = { hdr: Buffer.from(raw.subarray(0, stride)), state: Buffer.from(raw.subarray(stride)) };
        await save(name + '-hdr.bin', result.hdr); await save(name + '-state.bin', result.state); return result;
      }
      let encoder = device.createCommandEncoder(); primary.encode(encoder, plan.frame);
      const direct = await readPair(encoder, primary.hdr, 'direct');
      encoder = device.createCommandEncoder(); specular.encode(encoder, { fixture: primary, target, sequence: plan.frame });
      const specularInput = await readPair(encoder, target, 'specular-input');
      encoder = device.createCommandEncoder(); glossy.encode(encoder, { fixture: primary, input: target, target: glossyTarget, sequence: plan.frame });
      const actual = await readPair(encoder, glossyTarget, 'actual');
      const recordReadback = buffer(glossy.recordBytes.actual, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(glossy.recordBuffer(), 0, recordReadback, 0, glossy.recordBytes.actual);
      device.queue.submit([encoder.finish()]); await recordReadback.mapAsync(GPUMapMode.READ);
      let actualRecords;
      try { actualRecords = Buffer.from(new Uint8Array(recordReadback.getMappedRange())); } finally { recordReadback.unmap(); }
      await save('actual-records.bin', actualRecords);
      let multiRayPixels = 0, maximumRays = 0;
      for (let p = 0; p < W * H; p++) {
        const isGlossy = actualRecords.readFloatLE(p * 1120);
        const applyReflection = actualRecords.readFloatLE(p * 1120 + 32);
        assert.ok(Number.isFinite(isGlossy) && Number.isFinite(applyReflection));
        if (isGlossy < .5 || applyReflection < .5) continue;
        const count = actualRecords.readFloatLE(p * 1120 + 16);
        assert.ok(Number.isInteger(count) && count >= 1 && count <= 6);
        maximumRays = Math.max(maximumRays, count); if (count > 1) multiRayPixels++;
        for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++)
          assert.ok(Number.isFinite(actualRecords.readFloatLE(p * 1120 + 256 + i * 144 + 128 + c * 4)), 'Every active rough-reflection lane must write color');
      }
      assert.ok(multiRayPixels > 0 && maximumRays === 6, 'All six rough-reflection lanes must be exercised');
      encoder = device.createCommandEncoder(); glossy.encode(encoder, { name: 'original', fixture: primary, input: target, target: glossyTarget, sequence: plan.frame });
      const original = await readPair(encoder, glossyTarget, 'original');
      assert.deepEqual(actual.hdr, original.hdr, 'Compact and original Glossy must be byte-exact');
      encoder = device.createCommandEncoder(); glossy.encode(encoder, { name: 'wrong', fixture: primary, input: target, target: glossyTarget, sequence: plan.frame });
      const wrong = await readPair(encoder, glossyTarget, 'wrong'); assert.deepEqual(actual.state, wrong.state); assert.deepEqual(actual.state, direct.state);
      const rays = new Float32Array(W * H * 8);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const p = y * W + x, lens = [4, 6].map(c => decodeHalf(actual.state.readUInt16LE(p * 8 + c)));
        const ray = cameraRay(x, y, lens, scene); rays.set([...ray.origin, 0, ...ray.direction, 0], p * 8);
      }
      await save('reference-rays.bin', rays);
      encoder = device.createCommandEncoder(); primary.encode(encoder, { ...plan.frame, reference: true, rays });
      const referenceDirect = await readPair(encoder, primary.hdr, 'reference-direct');
      encoder = device.createCommandEncoder(); specular.encode(encoder, { name: 'reference', fixture: primary, target, sequence: plan.frame, rays });
      await readPair(encoder, target, 'reference-specular-input');
      encoder = device.createCommandEncoder(); glossy.encode(encoder, { name: 'reference', fixture: primary, input: target, target: glossyTarget, sequence: plan.frame, rays });
      const reference = await readPair(encoder, glossyTarget, 'reference');
      const parity = imageError(decode(actual.hdr), decode(reference.hdr)), wrongError = imageError(decode(wrong.hdr), decode(reference.hdr));
      const contribution = imageError(decode(actual.hdr), decode(specularInput.hdr));
      const directParity = imageError(decode(direct.hdr), decode(referenceDirect.hdr));
      for (const image of [actual, wrong, reference]) assert.ok(decode(image.hdr).every(Number.isFinite));
      assert.ok(parity.maximum <= .004, `Staged optical Glossy parity: ${JSON.stringify(parity)}`);
      assert.ok(directParity.maximum <= .004); assert.ok(wrongError.maximum > .004); assert.ok(contribution.maximum > .01);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], sequence: plan.frame, parity, directParity, wrongError, contribution,
        stageCount: 5, originalStageCount: 6, recordBytesPerPixel: 1120, originalRecordBytesPerPixel: 5344,
        compactionByteExact: true, multiRayPixels, maximumRays, fixtureRecordBytes: glossy.recordBytes, compileMs: glossy.compileMs,
        errors, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Fresh F16-lens primary/Direct/Specular input and dry five-stage optical Glossy. Six-stage byte-exact compaction control plus independent CPU-ray reference and wrong-lens rejection. Rough floor/sphere and emissive geometry. Lab only; no whole DOF/noise/world/native/FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; for (const r of resources) try { r.destroy(); } catch (error) { cleanup.push(error); }
      closing = true; let destroyed = false, timer;
      try { device.destroy(); destroyed = true; } catch (error) { cleanup.push(error); }
      if (destroyed) try { await Promise.race([device.lost, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Glossy fixture destruction deadline')), 2000);
      })]); } catch (error) { cleanup.push(error); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Glossy fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report)); return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });


