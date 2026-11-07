import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';
import { createWebGPUApertureIntegrationOwner } from '../rhi/webgpu-aperture-integration-owner.mjs';
import { loadCharacterVisibilityPose } from './helpers/character-visibility-reference.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { opticalFrameScene as scene, imageError } from './aperture-frame-reference.mjs';

const W = scene.width, H = scene.height, tiles = [[0, 0, 48, 32], [48, 0, 48, 32], [0, 32, 48, 32], [48, 32, 48, 32]];
const sha = b => createHash('sha256').update(b).digest('hex');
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
    const pin = prior.artifacts[name], stored = await readFile(new URL(pin.file, root)); assert.equal(sha(stored), pin.storedSha256);
    const raw = pin.compressed ? gunzipSync(stored) : stored; assert.equal(sha(raw), pin.sha256); await save('input-' + name, raw); return raw;
  };
  const uniform = await input('scene-uniform.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  const pose = await loadCharacterVisibilityPose(.4); await save('character-packet.bin', pose.packet.data);
  uniform.writeFloatLE(1, 83 * 4); uniform.writeFloatLE(-pose.packet.nodeCount, 98 * 4); uniform.writeFloatLE(pose.packet.triangleOffset, 99 * 4);
  uniform.writeFloatLE(0, 60 * 4 + 12); uniform.writeFloatLE(1, 48 + 12); uniform.writeFloatLE(1, 64 + 4); uniform.writeFloatLE(1, 64 + 8);
  uniform.writeFloatLE(30, 96); spheres.writeFloatLE(.92, 7 * 4); spheres.writeFloatLE(.01, 8 * 4);
  spheres.writeFloatLE(.8, (16 + 7) * 4); spheres.writeFloatLE(.46, (16 + 8) * 4); spheres.writeFloatLE(2, (32 + 9) * 4);
  boxes.writeFloatLE(.75, 15 * 4); boxes.writeFloatLE(.46, 19 * 4);
  await save('scene-uniform.bin', uniform); await save('scene-spheres.bin', spheres); await save('scene-boxes.bin', boxes);
  const material = JSON.parse(await readFile(new URL('../engine/character/material-textures.json', import.meta.url), 'utf8'));
  const textures = [];
  for (const [binding, role] of [[8, 'color'], [9, 'normal'], [11, 'roughness']]) {
    const bytes = await readFile(new URL('../assets/character/textures/' + material[role], import.meta.url));
    await save(`texture-${role}.png`, bytes); textures.push({ binding, png: PNG.sync.read(bytes) });
  }
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const timestamp = adapter.features.has('timestamp-query');
    const device = await adapter.requestDevice({ requiredFeatures: timestamp ? ['timestamp-query'] : [], requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], own = r => { resources.push(r); return r; }, errors = []; let closing = false, failure, transport; const integrations = [];
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); }); device.pushErrorScope('validation');
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    const texture = format => own(device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    try {
      const sceneBuffers = new Map([[0, buffer(uniform, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)], [1, buffer(spheres, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)],
        [6, buffer(boxes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)], [7, buffer(pose.packet.data, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)]]);
      for (const binding of [12, 16, 17]) sceneBuffers.set(binding, buffer(await input(`scene-binding${binding}.bin`), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, await input('dummy-texture.bin'), { bytesPerRow: 4 }, [1, 1]);
      const mapped = new Map();
      for (const { binding, png } of textures) {
        const t = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        const data = Buffer.alloc(png.data.length);
        for (let y = 0; y < png.height; y++) png.data.copy(data, y * png.width * 4, (png.height - 1 - y) * png.width * 4, (png.height - y) * png.width * 4);
        device.queue.writeTexture({ texture: t }, data, { bytesPerRow: png.width * 4 }, [png.width, png.height]); mapped.set(binding, t.createView());
      }
      const sceneLayout = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } } : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const sceneGroup = device.createBindGroup({ layout: sceneLayout, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
        resource: sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) : mapped.get(binding) ?? dummy.createView() })) });
      const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture);
      const colors = { lit: texture('rgba16float'), scratch: texture('rgba16float'), temp: texture('rgba16float') }, original = texture('rgba16float'), target = texture('rgba16float');
      const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }));
      device.queue.writeTexture({ texture: demand }, new Uint32Array(W * H / 64).fill(1), { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
      const tileBuffers = tiles.map(t => buffer(new Uint32Array(t), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST));
      transport = createWebGPUApertureTransport({ device, h, params, features: { reflections: true, glossy: true }, sceneLayout, capacity: [64, 64], maxTiles: 4,
        saveSource: (name, source) => save('transport-' + name + '.wgsl', source) });
      const beforeOff = transport.getStatus(); assert.equal(await transport.prepare(), false); assert.equal(transport.getStatus().recordBytes, 0);
      assert.equal(await transport.prepare({ enabled: true }), true);
      for (let t = 0; t < tiles.length; t++) {
        const owner = createWebGPUApertureIntegrationOwner({ device, capacity: [64, 64], maxSamplesPerTile: 16, maxPacketsPerFrame: 17, maxTilesPerFrame: 1,
          shaderFactories: { accumulate: h.ray.createRayApertureAccumulateWGSL, resolve: h.ray.createRayApertureResolveWGSL } });
        integrations.push(owner); assert.equal(await owner.prepare({ enabled: true }), true);
      }
      const receipts = [], images = new Map();
      for (const [generation, mode] of ['warmup', 'serial-a', 'batch', 'serial-b'].entries()) {
        const count = 16;
        const packets = Array.from({ length: count }, (_, sampleIndex) => buffer(packAperturePixelFrame({ sampleIndex, count, seed: 0, enabled: true }), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST));
        const encoder = device.createCommandEncoder(), query = timestamp ? own(device.createQuerySet({ type: 'timestamp', count: 2 })) : null;
        if (query) { const p = encoder.beginComputePass({ timestampWrites: { querySet: query, beginningOfPassWriteIndex: 0 } }); p.end(); }
        const encode = (tileIndex, sampleIndex, center = false) => transport.encodeSample({ encoder, sceneGroup, primary, colors, demand,
          sequenceBuffer: packets[sampleIndex], tileBuffer: tileBuffers[tileIndex], tile: tiles[tileIndex], center, primaryOwner: 'ray-aperture', lateRaster: false });
        const batch = center => transport.encodeBatchSample({ encoder, sceneGroup, primary, colors, demand,
          sequenceBuffer: packets[0], tiles: tiles.map((tile, i) => ({ tile, tileBuffer: tileBuffers[i] })),
          center, primaryOwner: 'ray-aperture', lateRaster: false });
        if (mode === 'batch') batch(true); else for (let t = 0; t < tiles.length; t++) encode(t, 0, true);
        encoder.copyTextureToTexture({ texture: colors.scratch }, { texture: original }, [W, H]);
        const sampleRow = 512, sampleBytes = sampleRow * 32, rawSamples = buffer(sampleBytes * count * tiles.length, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
        const tokens = integrations.map((owner, t) => {
          owner.beginFrame({ encoder, generation });
          return owner.beginTile({ enabled: true, key: 'tile' + t, original, target, demand, viewRect: [0, 0, W, H], inputRect: tiles[t], outputRect: tiles[t], sampleCount: count });
        });
        for (let sampleIndex = 0; sampleIndex < count; sampleIndex++) {
          if (mode === 'batch') transport.encodeBatchSample({ encoder, sceneGroup, primary, colors, demand,
            sequenceBuffer: packets[sampleIndex], tiles: tiles.map((tile, i) => ({ tile, tileBuffer: tileBuffers[i] })),
            center: false, primaryOwner: 'ray-aperture', lateRaster: false });
          else for (let t = 0; t < tiles.length; t++) encode(t, sampleIndex);
          for (const [t, [x, y, width, height]] of tiles.entries()) {
            encoder.copyTextureToBuffer({ texture: colors.scratch, origin: [x, y] }, { buffer: rawSamples, offset: (t * count + sampleIndex) * sampleBytes, bytesPerRow: sampleRow }, [width, height]);
            integrations[t].accumulate({ tile: tokens[t], sample: colors.scratch, sampleIndex });
          }
        }
        integrations.forEach((owner, t) => { owner.resolveTile(tokens[t]); owner.sealFrame(); });
        const outputs = [original, target].map(t => { const rb = buffer(W * H * 8, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ); encoder.copyTextureToBuffer({ texture: t }, { buffer: rb, bytesPerRow: W * 8 }, [W, H]); return rb; });
        let timeRead;
        if (query) {
          const p = encoder.beginComputePass({ timestampWrites: { querySet: query, endOfPassWriteIndex: 1 } }); p.end();
          const resolved = buffer(16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC); timeRead = buffer(16, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.resolveQuerySet(query, 0, 2, resolved, 0); encoder.copyBufferToBuffer(resolved, 0, timeRead, 0, 16);
        }
        device.queue.submit([encoder.finish()]); integrations.forEach(owner => owner.afterSubmit());
        const read = async (rb, name) => { await rb.mapAsync(GPUMapMode.READ); let raw; try { raw = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); } await save(name, raw); return raw; };
        const raw = await read(rawSamples, `samples-${mode}.bin`), sharp = await read(outputs[0], `sharp-${mode}.bin`), actual = await read(outputs[1], `mean-${mode}.bin`);
        let gpuMilliseconds = null;
        if (timeRead) { const rawTime = await read(timeRead, `timestamps-${mode}.bin`); const dt = rawTime.readBigUInt64LE(8) - rawTime.readBigUInt64LE(0); assert.ok(dt > 0n); gpuMilliseconds = Number(dt) / 1e6; }
        const expected = new Float64Array(W * H * 4), actualHdr = decode(actual), sharpHdr = decode(sharp);
        for (const [t, [ox, oy, width, height]] of tiles.entries()) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const p = (oy + y) * W + ox + x;
          for (let s = 0; s < count; s++) for (let c = 0; c < 3; c++) expected[p * 4 + c] += decodeHalf(raw.readUInt16LE((t * count + s) * sampleBytes + y * sampleRow + x * 8 + c * 2)) / count;
          expected[p * 4 + 3] = sharpHdr[p * 4 + 3]; assert.equal(actualHdr[p * 4 + 3], sharpHdr[p * 4 + 3]);
        }
        await save(`reference-${mode}-f64.bin`, expected);
        const parity = imageError(actualHdr, expected), defocusDifference = imageError(actualHdr, sharpHdr);
        assert.ok(actualHdr.every(Number.isFinite) && parity.maximum <= .004 && defocusDifference.maximum > .01);
        receipts.push({ mode, count, parity, defocusDifference, gpuMilliseconds }); images.set(mode, actual);
      }
      assert.deepEqual(images.get('batch'), images.get('serial-a'));
      assert.deepEqual(images.get('batch'), images.get('serial-b'));
      const priorMean = await readFile(new URL('../.air-agents/aperture-transport-material-frame-20261108/gpu/mean16.bin', import.meta.url));
      assert.deepEqual(images.get('batch'), priorMean); await save('prior-serial-mean16.bin', priorMean);
      const a = receipts.find(r => r.mode === 'serial-a').gpuMilliseconds;
      const b = receipts.find(r => r.mode === 'batch').gpuMilliseconds;
      const c = receipts.find(r => r.mode === 'serial-b').gpuMilliseconds;
      const timing = a && b && c ? { serialA: a, batch: b, serialB: c, driftPercent: Math.abs(a-c)/((a+c)/2)*100,
        minimumGainPercent: (1-b/Math.min(a,c))*100 } : null;
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], tiles, sampleRow: 512, sampleBytes: 16384, receipts,
        batchByteExact: true, timing, speedGate: !!timing && timing.driftPercent <= 5 && timing.minimumGainPercent >= 10,
        beforeOff, transport: transport.getStatus(), integrations: integrations.map(owner => owner.getStatus()), characterTriangles: pose.triangleCount,
        errors, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Stage-batched and serial dry fixture HDR with full character and four bounded F32 integration pools. Same-owner serial/batch/serial byte parity, controlled timestamps; not final bokeh, ordinary activation, native GPU or game FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = [];
      for (const owner of [...integrations, transport]) try { if (owner) await owner.dispose(); } catch (error) { cleanup.push(error); }
      for (const r of resources) try { r.destroy(); } catch (error) { cleanup.push(error); }
      closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Transport fixture destruction deadline')), 2000); })]); }
      catch (error) { cleanup.push(error); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Transport fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
