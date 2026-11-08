import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createOpticalCentralGuide } from '../shaders/webgpu/optical-central-guide.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { previousCharacterPoint, opticalSurfaceMotion, motionHalfStep } from './optical-motion-reference.mjs';
import { cameraRay } from './dof-occlusion-reference.mjs';
import { opticalFrameScene as scene } from './aperture-frame-reference.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { replayCentralGuideTemporal } from './helpers/central-guide-temporal-replay.mjs';

const sha = b => createHash('sha256').update(b).digest('hex'), W = 96, H = 64;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
const camera = { position: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], fov: 60, width: W, height: H, ySign: -1 };
export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const root = new URL('../docs/evidence/optical-motion-20261108/', import.meta.url), index = JSON.parse(await readFile(new URL('index.json', root)));
  const input = async name => {
    const p = index.priorArtifacts[name], stored = await readFile(new URL(p.file, root)); assert.equal(sha(stored), p.storedSha256);
    const raw = p.compressed ? gunzipSync(stored) : stored; assert.equal(sha(raw), p.sha256); assert.equal(raw.length, p.bytes); await save('input-' + name, raw); return raw;
  };
  const typed = b => Float32Array.from({ length: b.length / 4 }, (_, i) => b.readFloatLE(i * 4));
  const currentPositions = typed(await input('current-positions.bin')), previousPositions = typed(await input('previous-positions.bin'));
  const ib = await input('indices.bin'), indices = Uint32Array.from({ length: ib.length / 4 }, (_, i) => ib.readUInt32LE(i * 4)), uvs = typed(await input('uv.bin'));
  const current = { positions: currentPositions, indices, uvs }, previous = { positions: previousPositions, indices, uvs };
  const uniform = await input('static-uniform.bin'), spheres = await input('scene-spheres.bin');
  const staticPacket = await input('static-previous-packet.bin'), animatedPacket = await input('animated-previous-packet.bin'), policy = await input('static-policy.bin');
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass'))), source = createOpticalCentralGuide({ h, params }); await save('central-guide.wgsl', source);
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 6 } }), owned = [], errors = [];
    const own = r => (owned.push(r), r); let failure, closing = false;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); }); device.pushErrorScope('validation');
    const buffer = (data, usage) => { const r = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(r, 0, data); return r; };
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, uniformUsage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    try {
      const buffers = new Map([[1, buffer(spheres, storage)], [6, buffer(await input('scene-boxes.bin'), storage)], [7, buffer(await input('character-packet.bin'), storage)]]);
      for (const b of [12, 16, 17]) buffers.set(b, buffer(await input(`input-scene-binding${b}.bin`), storage));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, await input('input-dummy-texture.bin'), { bytesPerRow: 4 }, [1, 1]);
      const views = new Map();
      for (const [binding, role] of [[8, 'color'], [9, 'normal'], [11, 'roughness']]) {
        const png = PNG.sync.read(await input(`texture-${role}.png`)), data = Buffer.alloc(png.data.length);
        for (let y = 0; y < png.height; y++) png.data.copy(data, y * png.width * 4, (png.height - 1 - y) * png.width * 4, (png.height - y) * png.width * 4);
        const t = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        device.queue.writeTexture({ texture: t }, data, { bytesPerRow: png.width * 4 }, [png.width, png.height]); views.set(binding, t.createView());
      }
      const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(binding === 0 || buffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
          : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba32float'];
      const targets = formats.map(format => own(device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING })));
      const g1 = device.createBindGroupLayout({ entries: formats.map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } })) });
      const group1 = device.createBindGroup({ layout: g1, entries: targets.map((t, binding) => ({ binding, resource: t.createView() })) });
      const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: demand }, new Uint32Array(W * H / 64).fill(1), { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
      const g2 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }, { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] });
      const g3 = device.createBindGroupLayout({ entries: [0, 1, 2].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: binding === 2 ? 'read-only-storage' : 'uniform' } })) });
      const tile = buffer(new Uint32Array([0, 0, W, H]), uniformUsage), module = device.createShaderModule({ code: source });
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, g1, g2, g3] }), compute: { module, entryPoint: 'apertureVisibilityMain' } });
      const cases = [
        { id: 'static', packet: staticPacket, pose: current },
        { id: 'seed', packet: staticPacket, pose: current, sample: 3, seed: 15413 },
        { id: 'animated', packet: animatedPacket, pose: previous },
        { id: 'translation', packet: staticPacket, pose: current, camera: { ...camera, position: [-.03, .02, -.05] } },
        { id: 'roll', packet: staticPacket, pose: current, camera: { ...camera, right: [Math.cos(.07), Math.sin(.07), 0], up: [-Math.sin(.07), Math.cos(.07), 0] } },
        { id: 'bad-topology', packet: (() => { const b = Buffer.from(staticPacket); b.writeUInt32LE(b.readUInt32LE(32) ^ 1, 32); return b; })(), pose: current, invalidCharacter: true },
        { id: 'disabled', packet: Buffer.alloc(4), pose: current, disabled: true },
      ];
      const receipts = [], referenceRows = []; let baseline;
      for (const c of cases) {
        const previousCamera = c.camera ?? camera, bytes = Buffer.from(uniform), flags = Buffer.from(policy);
        const write = (at, v) => v.forEach((x, i) => bytes.writeFloatLE(x, at + i * 4));
        write(432, [...previousCamera.position, 60]); write(448, [...previousCamera.forward, 1]); write(464, [...previousCamera.right, -1]); write(480, [...previousCamera.up, 0]);
        if (c.disabled) flags.writeUInt32LE(0, 12);
        await save(`${c.id}-uniform.bin`, bytes); await save(`${c.id}-policy.bin`, flags);
        const group0 = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding, resource:
          binding === 0 ? { buffer: buffer(bytes, uniformUsage) } : buffers.has(binding) ? { buffer: buffers.get(binding) } : binding === 2 ? device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) : views.get(binding) ?? dummy.createView() })) });
        const group2 = device.createBindGroup({ layout: g2, entries: [{ binding: 0, resource: { buffer: buffer(packAperturePixelFrame({ sampleIndex: c.sample ?? 0, count: 4, seed: c.seed ?? 0, enabled: true }), uniformUsage) } }, { binding: 1, resource: demand.createView() }] });
        const group3 = device.createBindGroup({ layout: g3, entries: [tile, buffer(flags, uniformUsage), buffer(c.packet, storage)].map((b, binding) => ({ binding, resource: { buffer: b } })) });
        const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
        for (const [i, g] of [group0, group1, group2, group3].entries()) pass.setBindGroup(i, g);
        pass.dispatchWorkgroups(W / 8, H / 8); pass.end();
        const rowBytes = formats.map((_, i) => W * (i === 0 || i === 5 ? 16 : 8));
        const reads = rowBytes.map((row, i) => { const b = buffer(row * H, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST); encoder.copyTextureToBuffer({ texture: targets[i] }, { buffer: b, bytesPerRow: row }, [W, H]); return b; });
        device.queue.submit([encoder.finish()]); const raw = [];
        for (const [i, b] of reads.entries()) { await b.mapAsync(GPUMapMode.READ); try { raw.push(Buffer.from(new Uint8Array(b.getMappedRange()))); } finally { b.unmap(); } await save(`${c.id}-hit${i}.bin`, raw[i]); }
        if (!baseline) baseline = raw; else for (let i = 0; i < 4; i++) assert.deepEqual(raw[i], baseline[i]);
        if (c.id === 'seed') { assert.deepEqual(raw, baseline); }
        const actor = [], others = []; let invalid = 0;
        for (let i = 0; i < W * H; i++) {
          assert.equal(raw[3].readUInt32LE(i * 8 + 4), 0, 'Central lens must be zero');
          const g = Array.from({ length: 4 }, (_, k) => raw[5].readFloatLE(i * 16 + k * 4)); assert.ok(g.every(Number.isFinite));
          const isCharacter = (Math.round(decodeHalf(raw[2].readUInt16LE(i * 8 + 4))) & 2) !== 0;
          const t = raw[0].readFloatLE(i * 16 + 12), sphereId = decodeHalf(raw[2].readUInt16LE(i * 8 + 6));
          assert.equal(g[3], t <= 0 ? 0 : isCharacter ? 1 : sphereId >= 0 ? 3 + sphereId : 2, 'Surface class/slot key');
          (isCharacter ? actor : others).push(i);
          if (c.disabled || c.invalidCharacter && isCharacter) { assert.equal(g[1], 0); assert.equal(decodeHalf(raw[4].readUInt16LE(i * 8 + 4)), 0); invalid++; }
        }
        let maximumDepthError = 0, maximumCocError = 0, maximumMotionUnits = 0;
        if (!c.disabled && !c.invalidCharacter) for (const list of [actor, others]) for (let j = 0; j < 32; j++) {
          const i = list[Math.floor(j * list.length / 32)], x = i % W, y = Math.floor(i / W), ray = cameraRay(x, y, [0, 0], scene);
          const t = raw[0].readFloatLE(i * 16 + 12), g = Array.from({ length: 4 }, (_, k) => raw[5].readFloatLE(i * 16 + k * 4));
          const point = ray.direction.map((d, k) => ray.origin[k] + t * d), isCharacter = actor.includes(i);
          const prior = isCharacter ? previousCharacterPoint(current, c.pose, ray.origin, ray.direction) : null;
          if (isCharacter) assert.ok(prior && Math.abs(prior.distance - t) < .0001);
          const previousPoint = prior?.point ?? point;
          const expectedDepth = t > 0 ? point[2] : 0;
          const expectedPreviousDepth = t > 0 ? Math.max(0, previousPoint.reduce((sum, v, k) => sum + (v - previousCamera.position[k]) * previousCamera.forward[k], 0)) : 0;
          const inverse = Math.abs(1 / Math.max(t > 0 ? t : 1e6, .1) - 1 / Math.max(scene.focusDistance, .1));
          const coc = Math.min(32, .5 * scene.apertureDiameter * H / Math.tan(Math.PI / 6) * inverse / ray.direction[2]) * (t > 0 && t < scene.focusDistance ? -1 : 1);
          maximumDepthError = Math.max(maximumDepthError, Math.abs(g[0] - expectedDepth), Math.abs(g[1] - expectedPreviousDepth));
          maximumCocError = Math.max(maximumCocError, Math.abs(g[2] - coc));
          const expectedMotion = opticalSurfaceMotion({ point, previousPoint, direction: ray.direction, currentCamera: camera, previousCamera, sky: t < 0 });
          assert.ok(expectedMotion); const motion = [0, 1].map(k => decodeHalf(raw[4].readUInt16LE(i * 8 + k * 2)));
          maximumMotionUnits = Math.max(maximumMotionUnits, ...motion.map((v, k) => Math.abs(v - expectedMotion[k]) / (.002 + motionHalfStep(expectedMotion[k]))));
          referenceRows.push({ case: c.id, pixel: i, character: isCharacter, expectedDepth, expectedPreviousDepth, coc, expectedMotion, guide: g, motion });
        }
        assert.ok(actor.length > 32 && others.length > 32); assert.ok(maximumDepthError < .0001); assert.ok(maximumCocError < .0001); assert.ok(maximumMotionUnits <= 1);
        receipts.push({ id: c.id, actorPixels: actor.length, invalid, maximumDepthError, maximumCocError, maximumMotionUnits });
      }
      const sampledHit = await input('static-hit0.bin'); let sampledDepthDifferences = 0;
      for (let i = 0; i < W * H; i++) if (sampledHit.readFloatLE(i * 16 + 12) !== baseline[0].readFloatLE(i * 16 + 12)) sampledDepthDifferences++;
      assert.ok(sampledDepthDifferences > 100, 'A zero stored lens alone is not central geometry proof');
      const temporal = await replayCentralGuideTemporal({ device, own, primary: targets, staticRaw: baseline, save, width: W, height: H });
      await save('reference-rows.json', JSON.stringify(referenceRows)); assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], receipts, temporal, sampledDepthDifferences, characterTriangles: indices.length / 3, errors,
        qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual full-mesh central guide depth/previous pose/CoC/motion producer, seed invariance, independent indexed CPU correspondence. Not temporal owner, full footprint reactivity, moving rendered image, native GPU or FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; closing = true; for (const r of owned) try { r.destroy(); } catch (e) { cleanup.push(e); } let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Central guide destruction deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Central guide cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
