import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { sampleAperturePixel } from '../engine/render/aperture-pixel-samples.mjs';
import { opticalFrameScene as scene, imageError } from './aperture-frame-reference.mjs';
import { cameraRay } from './dof-occlusion-reference.mjs';
import { createAperturePixelFixture } from './helpers/aperture-pixel-fixture.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { planApertureLensState } from '../engine/render/aperture-lens-state-plan.mjs';
import { createApertureIndirectFixture } from './helpers/aperture-indirect-fixture.mjs';

const W = scene.width, H = scene.height, row = Math.ceil(W * 8 / 256) * 256, stride = row * H;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, lineLighting: false,
  cloudTransport: false, primarySkyDeferred: false };
const sha = b => createHash('sha256').update(b).digest('hex');
const decode = b => Float64Array.from({ length: W * H * 4 }, (_, i) => decodeHalf(b.readUInt16LE(i * 2)));

export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const plan = planApertureLensState({ sourceSize: [W, H], viewRect: [0, 0, W, H],
    primaryOwner: 'ray-aperture', lateRaster: false, primaryGeneration: 0, enabled: true, sampleIndex: 0, count: 4, seed: 0 });
  await save('host-plan.json', JSON.stringify(plan, null, 2));
  const root = new URL('../docs/evidence/aperture-frame-20261107/', import.meta.url);
  const prior = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
  const input = async name => {
    const pin = prior.artifacts[name], stored = await readFile(new URL(pin.file, root));
    assert.equal(sha(stored), pin.storedSha256); const b = pin.compressed ? gunzipSync(stored) : stored;
    assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); await save('input-' + name, b); return b;
  };
  const uniform = await input('scene-uniform.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  const offsets = JSON.parse(await readFile(new URL('../docs/evidence/aperture-visibility-20261107/gpu/report.json', import.meta.url), 'utf8')).fieldOffsets;
  uniform.writeFloatLE(1, offsets.renderOriginPad + 12);
  // Headlamp-only lighting cannot exercise the one-bounce integrator, which
  // receives Sun/sky/emission. Author one real emissive surface for this gate.
  spheres.writeFloatLE(2, (2 * 16 + 9) * 4);
  await save('active-scene-spheres.bin', spheres);
  await save('active-scene-uniform.bin', uniform);
  const h = withApertureLensState(await loadRayTransport('glass'));
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' });
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], own = r => { resources.push(r); return r; }, errors = [];
    let failure, closing = false;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    device.pushErrorScope('validation');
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
      const args = { device, params, width: W, height: H, sceneBuffers, sceneUniform: uniform, dummy,
        sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }), own };
      const fixture = await createAperturePixelFixture({ ...args, h, save });
      async function capture(f, options, name) {
        const encoder = device.createCommandEncoder(), rb = buffer(stride * 2, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
        f.encode(encoder, options);
        encoder.copyTextureToBuffer({ texture: f.hdr }, { buffer: rb, bytesPerRow: row }, [W, H]);
        encoder.copyTextureToBuffer({ texture: f.primary[3] }, { buffer: rb, bytesPerRow: row, offset: stride }, [W, H]);
        device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ); let raw;
        try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
        const hdr = Buffer.from(raw.subarray(0, stride)), state = Buffer.from(raw.subarray(stride));
        await save(name + '-hdr.bin', hdr); await save(name + '-hit3.bin', state); return { hdr, state };
      }
      const sequence = plan.frame, actual = await capture(fixture, sequence, 'actual');
      const indirect = await createApertureIndirectFixture({ device, h, params, sceneBuffers, uniform, dummy,
        sampler: args.sampler, own, save });
      const effectTarget = own(device.createTexture({ size: [W, H], format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
      async function captureIndirect(name, rays) {
        const encoder = device.createCommandEncoder(), rb = buffer(stride, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        indirect.encode(encoder, { name, fixture, target: effectTarget, sequence, rays });
        encoder.copyTextureToBuffer({ texture: effectTarget }, { buffer: rb, bytesPerRow: row }, [W, H]);
        device.queue.submit([encoder.finish()]); await rb.mapAsync(GPUMapMode.READ); let raw;
        try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); }
        await save('indirect-' + name + '-hdr.bin', raw); return raw;
      }
      const indirectActual = await captureIndirect('actual'), indirectWrong = await captureIndirect('wrong');
      const rays = new Float32Array(W * H * 8); let maximumLensDelta = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const p = y * W + x, lens = [4, 6].map(c => decodeHalf(actual.state.readUInt16LE(p * 8 + c)));
        assert.ok(lens.every(Number.isFinite) && lens[0] ** 2 + lens[1] ** 2 <= 1);
        const original = sampleAperturePixel({ pixel: [x, y], ...sequence });
        maximumLensDelta = Math.max(maximumLensDelta, ...lens.map((v, c) => Math.abs(v - original[c])));
        assert.ok(lens.every((v, c) => Math.abs(v - original[c]) <= .002), 'F16 state must remain close to its authored disc point');
        const ray = cameraRay(x, y, lens, scene); rays.set([...ray.origin, 0, ...ray.direction, 0], p * 8);
      }
      await save('cpu-rays-from-state.bin', rays);
      const reference = await capture(fixture, { ...sequence, reference: true, rays }, 'reference');
      const indirectReference = await captureIndirect('reference', rays);
      const indirectParity = imageError(decode(indirectActual), decode(indirectReference));
      const indirectWrongError = imageError(decode(indirectWrong), decode(indirectReference));
      const indirectContribution = imageError(decode(indirectActual), decode(actual.hdr));
      assert.ok(indirectParity.maximum <= .004, `Optical Indirect CPU-camera parity failed: ${JSON.stringify(indirectParity)}`);
      assert.ok(indirectWrongError.maximum > .004); assert.ok(indirectContribution.maximum > .01, 'Indirect must actually contribute');
      const parity = imageError(decode(actual.hdr), decode(reference.hdr));
      assert.ok(parity.maximum <= .004, `Stored ray disagrees with independent CPU camera: ${JSON.stringify(parity)}`);
      // Wrong-lens control changes only the Direct camera reconstruction. The
      // actual optical primary and stored state must remain identical.
      const originalBuilder = h.window.EngineDirectTransportBuilder;
      const wrong = { ...h, window: { ...h.window, EngineDirectTransportBuilder: { ...originalBuilder,
        createApertureDirectTransport: graph => {
          const result = originalBuilder.createApertureDirectTransport(graph), files = {};
          for (const [name, code] of Object.entries(result.files)) {
            assert.equal(code.split('apertureStateLens = stateLens;').length, 2);
            files[name] = code.replace('apertureStateLens = stateLens;', 'apertureStateLens = vec2f(0.0);');
          }
          return { ...result, files };
        },
      } } };
      const wrongFixture = await createAperturePixelFixture({ ...args, h: wrong, save: (name, bytes) => save('wrong-' + name, bytes) });
      const control = await capture(wrongFixture, sequence, 'wrong'); assert.deepEqual(control.state, actual.state);
      const wrongError = imageError(decode(control.hdr), decode(reference.hdr)); assert.ok(wrongError.maximum > .004);
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], sequence, parity, wrongError, maximumLensDelta, stateABI: h.opticalLensStateABI,
        indirectParity, indirectWrongError, indirectContribution, compileMs: fixture.compileMs, indirectCompileMs: indirect.compileMs,
        errors, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'F16-authoritative lens state traced before packing and consumed by Direct5 and enabled Indirect; actual per-pixel CPU-camera HDR and wrong-lens controls. Lab only, no other effects/late raster/history/ordinary/FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; for (const r of resources) try { r.destroy(); } catch (error) { cleanup.push(error); }
      closing = true; let destroyed = false, timer;
      try { device.destroy(); destroyed = true; } catch (error) { cleanup.push(error); }
      if (destroyed) try { await Promise.race([device.lost, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Lens-state fixture destruction deadline')), 2000);
      })]); } catch (error) { cleanup.push(error); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Lens-state cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report)); return { ...report, pins };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
