import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { createOpticalEvidenceReader } from './helpers/optical-evidence-reader.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createWebGPUApertureTransport } from '../rhi/webgpu-aperture-transport.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = 512, H = 320, N = W * H, sha = b => createHash('sha256').update(b).digest('hex');
/** Replay sharp CENTRAL transport only. Raw outputs have no exposure, final
 * camera optics, DOF reconstruction or temporal accumulation applied. */
export async function run([dawn, output]) {
  assert.ok(isAbsolute(dawn) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), bytes, { flag: 'wx' }); pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const archive = await createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
  await save('input-index.json', archive.indexBytes); await save('tool-source.mjs.txt', await readFile(new URL(import.meta.url)));
  for (const path of ['tools/helpers/optical-evidence-reader.mjs', 'rhi/webgpu-aperture-transport.mjs',
    'shaders/webgpu/aperture-transport-graph.mjs', 'shaders/webgpu/aperture-lens-state.mjs', 'shaders/webgpu/character-bvh-visibility.mjs'])
    await save('source-' + path.replaceAll('/', '__') + '.txt', await readFile(new URL('../' + path, import.meta.url)));
  const input = async name => { const b = await archive.readArtifact(name); await save('input-' + name, b); return b; };
  const retained = JSON.parse(await input('report.json'));
  assert.equal(retained.executionPassed, true); assert.equal(retained.width, W); assert.equal(retained.height, H); assert.deepEqual(retained.errors, []);
  const data = new Map();
  for (const binding of [1, 6, 12]) data.set(binding, await input(`executed-binding${binding}.bin`));
  for (const binding of [16, 17]) data.set(binding, await input(`input-input-scene-binding${binding}.bin`));
  assert.equal(data.get(1).length, 32 * 16 * 4); assert.equal(data.get(6).length, 32 * 24 * 4); assert.equal(data.get(12).length, 8 * 12 * 4);
  const dummyBytes = await input('input-input-dummy-texture.bin'); assert.equal(dummyBytes.length, 4);
  const images = [];
  for (const [binding, name] of [[8, 'input-texture-color.png'], [9, 'input-texture-normal.png'], [11, 'input-texture-roughness.png'],
    [13, 'lab-texture13.png'], [14, 'lab-texture14.jpg']]) {
    const bytes = await input(name);
    images.push({ binding, image: name.endsWith('.jpg') ? jpeg.decode(bytes, { useTArray: true }) : PNG.sync.read(bytes) });
  }
  const frames = [];
  for (const frame of [16, 32, 48]) {
    const uniform = await input(`frame${frame}-uniform.bin`), bvh = await input(`frame${frame}-bvh.bin`);
    assert.equal(uniform.length, 512); assert.equal(uniform.readFloatLE(0), W); assert.equal(uniform.readFloatLE(4), H); assert.equal(uniform.readFloatLE(8), 0);
    assert.equal(uniform.readFloatLE(27 * 4), 31); assert.equal(uniform.readFloatLE(31 * 4), 8); assert.equal(uniform.readFloatLE(90 * 4), 2);
    assert.equal(uniform.readFloatLE(83 * 4), 1);
    const nodes = -uniform.readFloatLE(98 * 4), base = uniform.readFloatLE(99 * 4);
    assert.ok(Number.isInteger(nodes) && nodes > 0); assert.equal(base, nodes * 8); assert.equal(bvh.length / 4, base + 94800 * 16);
    assert.ok(uniform.readFloatLE(40) > .0001 && uniform.readFloatLE(44) > 0);
    frames.push({ frame, uniform, bvh });
  }
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false, cloudTransport: false, lineLighting: true };
  const api = await import(pathToFileURL(dawn).href); Object.assign(globalThis, api.globals);
  const result = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 7 } });
    const resources = [], errors = [], own = r => (resources.push(r), r); let transport, failure, closing = false;
    const listener = e => errors.push(String(e.error.message)); device.addEventListener('uncapturederror', listener);
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); });
    const buffer = (bytes, usage) => { const b = own(device.createBuffer({ size: typeof bytes === 'number' ? bytes : bytes.byteLength, usage }));
      if (typeof bytes !== 'number') device.queue.writeBuffer(b, 0, bytes); return b; };
    const texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    try {
      device.pushErrorScope('validation');
      const baseBuffers = new Map([...data].map(([binding, bytes]) => [binding, buffer(bytes, storage)]));
      const mapped = new Map();
      for (const { binding, image } of images) {
        assert.ok(image.width > 0 && image.height > 0);
        const t = own(device.createTexture({ size: [image.width, image.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        const pixels = Buffer.alloc(image.width * image.height * 4);
        for (let y = 0; y < image.height; y++) pixels.set(image.data.subarray((image.height - 1 - y) * image.width * 4, (image.height - y) * image.width * 4), y * image.width * 4);
        device.queue.writeTexture({ texture: t }, pixels, { bytesPerRow: image.width * 4 }, [image.width, image.height]); mapped.set(binding, t.createView());
      }
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, dummyBytes, { bytesPerRow: 4 }, [1, 1]);
      const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
      const bindings = new Set([0, 1, 6, 7, 12, 16, 17]);
      const layout = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(bindings.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
          : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      transport = createWebGPUApertureTransport({ device, h, params, sceneLayout: layout,
        capacity: [128, 128], maxTiles: 1, bindingCache: true, features: { reflections: true, glossy: true },
        saveSource: (name, code) => save(name + '.wgsl', code) });
      assert.equal(await transport.prepare({ enabled: true }), true);
      const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture);
      const colors = Object.fromEntries(['lit', 'temp', 'scratch'].map(name => [name, texture('rgba16float')]));
      const poison32 = new Uint32Array(N * 4).fill(0x7fc0a111), poison16 = new Uint16Array(N * 4).fill(0x7e11);
      const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      const demandData = new Uint32Array(N / 64).fill(1); device.queue.writeTexture({ texture: demand }, demandData, { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]); await save('demand.bin', demandData);
      const fullTile = new Uint32Array([0, 0, W, H]), fullTileBuffer = buffer(fullTile, ub); await save('full-tile.bin', fullTile);
      const tiles = []; for (let y = 0; y < H; y += 128) for (let x = 0; x < W; x += 128) {
        const tile = [x, y, Math.min(128, W - x), Math.min(128, H - y)]; tiles.push({ tile, tileBuffer: buffer(new Uint32Array(tile), ub) });
      }
      await save('tiles.json', JSON.stringify(tiles.map(t => t.tile)));
      const transfer = h.builder.functionRange(h.ray.createRayFinishToneWGSL(), 'displayTransfer').text;
      const displayCode = `@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var output:texture_storage_2d<rgba8unorm,write>;
${transfer}
@compute @workgroup_size(8,8) fn qaSharpDisplay(@builtin(global_invocation_id) gid:vec3u) {
  if(any(gid.xy>=textureDimensions(output))){return;}
  textureStore(output,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));
}`;
      await save('sharp-display.wgsl', displayCode);
      const module = device.createShaderModule({ code: displayCode }); assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
      const display = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'qaSharpDisplay' } });
      const pngTexture = own(device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
      const records = [];
      for (const { frame, uniform, bvh } of frames) {
        for (const t of [...primary, ...Object.values(colors)]) device.queue.writeTexture({ texture: t }, t.format === 'rgba32float' ? poison32 : poison16,
          { bytesPerRow: W * (t.format === 'rgba32float' ? 16 : 8) }, [W, H]);
        // Separate immutable buffers per replay frame; no queued uniform/BVH rewrite.
        const current = new Map(baseBuffers); current.set(0, buffer(uniform, ub)); current.set(7, buffer(bvh, storage));
        const sceneGroup = device.createBindGroup({ layout, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
          resource: current.has(binding) ? { buffer: current.get(binding) } : binding === 2 ? sampler : mapped.get(binding) ?? dummy.createView() })) });
        const sequence = packAperturePixelFrame({ sampleIndex: frame - 1, count: 64, seed: 0, enabled: true });
        const sequenceBuffer = buffer(sequence, ub); await save(`frame${frame}-sequence.bin`, sequence);
        const encoder = device.createCommandEncoder();
        const common = { encoder, sceneGroup, primary, demand, sequenceBuffer, primaryOwner: 'ray-aperture', lateRaster: false, center: true };
        const primaryTicket = transport.encodePrimary({ ...common, tileBuffer: fullTileBuffer });
        let color; for (const work of tiles) color = transport.encodeSample({ ...common, colors, ...work, primaryTicket });
        const pngGroup = device.createBindGroup({ layout: display.getBindGroupLayout(0), entries: [{ binding: 0, resource: color.createView() }, { binding: 1, resource: pngTexture.createView() }] });
        const p = encoder.beginComputePass(); p.setPipeline(display); p.setBindGroup(0, pngGroup); p.dispatchWorkgroups(W / 8, H / 8); p.end();
        const reads = [['color', color, 8], ['depth', primary[0], 16], ['material', primary[2], 8], ['lens-state', primary[3], 8], ['display', pngTexture, 4]].map(([name, t, bpp]) => {
          const b = buffer(N * bpp, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
          encoder.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: W * bpp }, [W, H]); return { name, b };
        });
        device.queue.submit([encoder.finish()]); await device.queue.onSubmittedWorkDone();
        const raw = {};
        for (const { name, b } of reads) { await b.mapAsync(GPUMapMode.READ);
          try { raw[name] = Buffer.from(new Uint8Array(b.getMappedRange())); } finally { b.unmap(); } }
        let maximumRgb = 0;
        for (let pixel = 0; pixel < N; pixel++) {
          for (let c = 0; c < 4; c++) { assert.ok(Number.isFinite(decodeHalf(raw.color.readUInt16LE(pixel * 8 + c * 2)))); assert.ok(Number.isFinite(raw.depth.readFloatLE(pixel * 16 + c * 4))); }
          assert.ok(raw.depth.readFloatLE(pixel * 16 + 12) > 0, 'central rays inside the authored closed Lab must hit real geometry');
          for (let c = 0; c < 3; c++) maximumRgb = Math.max(maximumRgb, decodeHalf(raw.color.readUInt16LE(pixel * 8 + c * 2)));
          assert.equal(raw['lens-state'].readUInt16LE(pixel * 8 + 4), 0); assert.equal(raw['lens-state'].readUInt16LE(pixel * 8 + 6), 0);
        }
        assert.ok(maximumRgb > 0, 'fresh transport must have a nonzero radiance witness');
        await save(`frame${frame}-color.bin`, raw.color); await save(`frame${frame}-depth.bin`, raw.depth);
        await save(`frame${frame}-material.bin`, raw.material);
        await save(`frame${frame}-lens-state.bin`, raw['lens-state']); await save(`frame${frame}-uniform.bin`, uniform);
        const png = new PNG({ width: W, height: H }); png.data.set(raw.display); await save(`frame${frame}-sharp.png`, PNG.sync.write(png));
        records.push({ frame, color: `frame${frame}-color.bin`, depth: `frame${frame}-depth.bin`, material: `frame${frame}-material.bin`, uniform: `frame${frame}-uniform.bin`, centerLensPixels: N });
      }
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      const beforeDispose = transport.getStatus(); await transport.dispose();
      return { executionPassed: true, width: W, height: H, records, params, errors, beforeDispose, afterDispose: transport.getStatus(),
        qualityAccepted: false, ordinaryAccepted: false, performanceAccepted: false,
        scope: 'Sharp central full-mesh Lab transport replay. Raw color is unexposed final transport; depth is central primary Hit0. PNG uses literal shared displayTransfer only, with no final optics/exposure. Not reconstructed DOF, ordinary game or FPS.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; try { await transport?.dispose(); } catch (e) { cleanup.push(e); }
      try { await device.queue.onSubmittedWorkDone(); } catch (e) { cleanup.push(e); }
      for (const r of resources.reverse()) try { r.destroy(); } catch (e) { cleanup.push(e); }
      closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Sharp replay device-loss deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      try { device.removeEventListener('uncapturederror', listener); } catch (e) { cleanup.push(e); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Sharp Lab cleanup');
    }
  });
  await save('report.json', JSON.stringify({ ...result, pins }, null, 2)); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });
