import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalMotionPrimary } from '../shaders/webgpu/optical-primary-motion.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';
import { packOpticalMotionFrame } from '../engine/render/optical-motion-frame.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { loadCharacterVisibilityPose } from './helpers/character-visibility-reference.mjs';
import { previousCharacterPoint, opticalSurfaceMotion, motionHalfStep } from './optical-motion-reference.mjs';
import { cameraRay } from './dof-occlusion-reference.mjs';
import { opticalFrameScene as scene } from './aperture-frame-reference.mjs';
import { decodeHalf } from './dof-prefilter-gpu.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

const W = scene.width, H = scene.height, sha = b => createHash('sha256').update(b).digest('hex');
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
const baseCamera = { position: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], fov: 60, width: W, height: H, ySign: -1 };

export async function run([modulePath, output]) {
  assert.ok(isAbsolute(modulePath) && isAbsolute(output)); await mkdir(output);
  const pins = {}, save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value) : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);
    await writeFile(join(output, name), b, { flag: 'wx' }); pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  const current = await loadCharacterVisibilityPose(.4), previous = await loadCharacterVisibilityPose(0);
  assert.deepEqual(current.indices, previous.indices); assert.notDeepEqual(current.positions, previous.positions);
  for (const [name, data] of Object.entries({ 'current-positions.bin': current.positions, 'previous-positions.bin': previous.positions,
    'indices.bin': current.indices, 'uv.bin': current.uvs, 'character-packet.bin': current.packet.data })) await save(name, data);
  const packet = createCharacterPreviousGeometry({ indices: current.indices, vertexCount: current.vertexCount });
  packet.update({ positions: current.positions, poseGeneration: 0 }); const staticPacket = new Uint32Array(packet.data);
  packet.update({ positions: previous.positions, poseGeneration: 0 }); const previousPacket = new Uint32Array(packet.data);
  await save('static-previous-packet.bin', staticPacket); await save('animated-previous-packet.bin', previousPacket);
  const root = new URL('../docs/evidence/aperture-frame-20261107/', import.meta.url), prior = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
  const input = async name => {
    const pin = prior.artifacts[name], stored = await readFile(new URL(pin.file, root)); assert.equal(sha(stored), pin.storedSha256);
    const b = pin.compressed ? gunzipSync(stored) : stored; assert.equal(sha(b), pin.sha256); await save('input-' + name, b); return b;
  };
  const nominal = await input('scene-uniform.bin'), spheres = await input('scene-spheres.bin'), boxes = await input('scene-boxes.bin');
  nominal.writeFloatLE(1, 83 * 4); nominal.writeFloatLE(-current.packet.nodeCount, 98 * 4); nominal.writeFloatLE(current.packet.triangleOffset, 99 * 4);
  for (let s = 0; s < 3; s++) for (let c = 0; c < 3; c++) spheres.writeFloatLE(spheres.readFloatLE((s * 16 + c) * 4), (s * 16 + 12 + c) * 4);
  await save('scene-spheres.bin', spheres); await save('scene-boxes.bin', boxes);
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass'))), source = createOpticalMotionPrimary({ h, params });
  const wrongAnchor = 'let velocity=(currentUv-previousUv)*uResolution();'; assert.equal(source.split(wrongAnchor).length, 2);
  const wrongSource = source.replace(wrongAnchor, 'let velocity=(motionUvFromPixel(pixel)-previousUv)*uResolution();');
  await save('motion-primary.wgsl', source); await save('motion-wrong-lens.wgsl', wrongSource);
  const material = JSON.parse(await readFile(new URL('../engine/character/material-textures.json', import.meta.url), 'utf8')), inputs = [];
  for (const [binding, role] of [[8, 'color'], [9, 'normal'], [11, 'roughness']]) {
    const bytes = await readFile(new URL('../assets/character/textures/' + material[role], import.meta.url)); await save(`texture-${role}.png`, bytes); inputs.push({ binding, png: PNG.sync.read(bytes) });
  }
  const api = await import(pathToFileURL(modulePath).href); Object.assign(globalThis, api.globals);
  const report = await withDawnRuntime(api.create(['backend=d3d12']), async gpu => {
    const adapter = await gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }); assert.ok(adapter && !adapter.info.isFallbackAdapter);
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageTexturesPerShaderStage: 5 } });
    const resources = [], own = r => { resources.push(r); return r; }, errors = []; let closing = false, failure;
    device.addEventListener('uncapturederror', e => errors.push(String(e.error.message)));
    device.lost.then(info => { if (!closing || info.reason !== 'destroyed') errors.push(info.message); }); device.pushErrorScope('validation');
    const buffer = (data, usage) => { const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage })); if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b; };
    try {
      const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
      const sceneBuffers = new Map([[1, buffer(spheres, storage)], [6, buffer(boxes, storage)], [7, buffer(current.packet.data, storage)]]);
      for (const binding of [12, 16, 17]) sceneBuffers.set(binding, buffer(await input(`scene-binding${binding}.bin`), storage));
      const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: dummy }, await input('dummy-texture.bin'), { bytesPerRow: 4 }, [1, 1]);
      const textureViews = new Map();
      for (const { binding, png } of inputs) {
        const t = own(device.createTexture({ size: [png.width, png.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
        const data = Buffer.alloc(png.data.length); for (let y = 0; y < png.height; y++) png.data.copy(data, y * png.width * 4, (png.height - 1 - y) * png.width * 4, (png.height - y) * png.width * 4);
        device.queue.writeTexture({ texture: t }, data, { bytesPerRow: png.width * 4 }, [png.width, png.height]); textureViews.set(binding, t.createView());
      }
      const g0 = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
        ...(binding === 0 || sceneBuffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
          : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
      const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba16float'];
      const targets = formats.map(format => own(device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC })));
      const g1 = device.createBindGroupLayout({ entries: formats.map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } })) });
      const group1 = device.createBindGroup({ layout: g1, entries: targets.map((t, binding) => ({ binding, resource: t.createView() })) });
      const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      device.queue.writeTexture({ texture: demand }, new Uint32Array(W * H / 64).fill(1), { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]);
      const g2 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } }, { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] });
      const group2 = device.createBindGroup({ layout: g2, entries: [{ binding: 0, resource: { buffer: buffer(packAperturePixelFrame({ sampleIndex: 0, count: 4, seed: 0, enabled: true }), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } }, { binding: 1, resource: demand.createView() }] });
      const g3 = device.createBindGroupLayout({ entries: [...[0, 1].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } })),
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
      const tile = buffer(new Uint32Array([0, 0, W, H]), GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), pipelines = {};
      for (const [name, code] of [['actual', source], ['wrong', wrongSource]]) {
        const module = device.createShaderModule({ code }); assert.deepEqual((await module.getCompilationInfo()).messages.filter(m => m.type === 'error'), []);
        pipelines[name] = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [g0, g1, g2, g3] }), compute: { module, entryPoint: 'apertureVisibilityMain' } });
      }
      const cases = [
        { id: 'static', packet: staticPacket, pose: current },
        { id: 'animated', packet: previousPacket, pose: previous },
        { id: 'translation', packet: staticPacket, pose: current, camera: { ...baseCamera, position: [-.03, 0, 0] } },
        { id: 'roll', packet: staticPacket, pose: current, camera: { ...baseCamera, right: [Math.cos(.07), Math.sin(.07), 0], up: [-Math.sin(.07), Math.cos(.07), 0] } },
        { id: 'bad-topology', packet: (() => { const p = new Uint32Array(staticPacket); p[8] ^= 1; return p; })(), invalidCharacter: true },
        { id: 'bad-generation', packet: (() => { const p = new Uint32Array(staticPacket); p[7] = 99; return p; })(), invalidCharacter: true },
        { id: 'frame-gap', packet: staticPacket, invalidAll: true },
        { id: 'disabled', packet: new Uint32Array(1), invalidAll: true },
      ];
      let baseline; const receipts = [], referenceRows = [];
      for (const c of [...cases, { ...cases[0], id: 'wrong-lens', wrong: true }]) {
        const camera = c.camera ?? baseCamera, bytes = Buffer.from(nominal);
        const write = (at, values) => values.forEach((v, i) => bytes.writeFloatLE(v, at + i * 4));
        write(432, [...camera.position, camera.fov]); write(448, [...camera.forward, 1]); write(464, [...camera.right, -1]); write(480, [...camera.up, 0]);
        const policy = packOpticalMotionFrame({ currentGeneration: 1, previousGeneration: 0, topologyId: packet.topologyId, enabled: c.id !== 'disabled', staticWorld: true, spheres: true });
        if (c.id === 'frame-gap') policy[0] = 4;
        await save(`${c.id}-uniform.bin`, bytes); await save(`${c.id}-policy.bin`, policy);
        if (c.invalidCharacter || c.id === 'disabled') await save(`${c.id}-packet.bin`, c.packet);
        const group0 = device.createBindGroup({ layout: g0, entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
          resource: binding === 0 ? { buffer: buffer(bytes, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) }
            : sceneBuffers.has(binding) ? { buffer: sceneBuffers.get(binding) } : binding === 2 ? device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) : textureViews.get(binding) ?? dummy.createView() })) });
        const group3 = device.createBindGroup({ layout: g3, entries: [{ binding: 0, resource: { buffer: tile } }, { binding: 1, resource: { buffer: buffer(policy, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST) } },
          { binding: 2, resource: { buffer: buffer(c.packet, storage) } }] });
        const encoder = device.createCommandEncoder(), p = encoder.beginComputePass();
        try { p.setPipeline(pipelines[c.wrong ? 'wrong' : 'actual']); p.setBindGroup(0, group0); p.setBindGroup(1, group1); p.setBindGroup(2, group2); p.setBindGroup(3, group3); p.dispatchWorkgroups(W / 8, H / 8); } finally { p.end(); }
        const reads = formats.map((f, i) => { const row = W * (i === 0 ? 16 : 8), rb = buffer(row * H, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ); encoder.copyTextureToBuffer({ texture: targets[i] }, { buffer: rb, bytesPerRow: row }, [W, H]); return rb; });
        device.queue.submit([encoder.finish()]); const raw = [];
        for (const [i, rb] of reads.entries()) { await rb.mapAsync(GPUMapMode.READ); let b; try { b = Buffer.from(new Uint8Array(rb.getMappedRange())); } finally { rb.unmap(); } await save(`${c.id}-hit${i}.bin`, b); raw.push(b); }
        if (!baseline) baseline = raw; else for (let i = 0; i < 4; i++) assert.deepEqual(raw[i], baseline[i], `Motion policy must not change primary ${i}`);
        const characters = [], others = []; let valid = 0, reactive = 0, movedCharacters = 0, maximumStatic = 0, wrongMaximum = 0, unprojectable = 0;
        for (let i = 0; i < W * H; i++) {
          const isCharacter = (Math.round(decodeHalf(raw[2].readUInt16LE(i * 8 + 4))) & 2) !== 0;
          (isCharacter ? characters : others).push(i);
          const m = [0, 1, 2, 3].map(k => decodeHalf(raw[4].readUInt16LE(i * 8 + k * 2))); assert.ok(m.every(Number.isFinite));
          let invalid = c.invalidAll || c.invalidCharacter && isCharacter;
          if (!invalid && !isCharacter) {
            const lens = [4, 6].map(k => decodeHalf(raw[3].readUInt16LE(i * 8 + k)));
            const ray = cameraRay(i % W, Math.floor(i / W), lens, scene), depth = raw[0].readFloatLE(i * 16 + 12);
            const point = ray.origin.map((v, k) => v + ray.direction[k] * depth);
            const expected = opticalSurfaceMotion({ point, previousPoint: point, direction: ray.direction, currentCamera: baseCamera, previousCamera: camera, sky: depth < 0 });
            if (!expected || expected.some(v => Math.abs(v) > 65504)) { invalid = true; unprojectable++; }
          }
          assert.equal(m[2], invalid ? 0 : 1, `${c.id} pixel${i} character=${isCharacter}`); if (invalid) assert.equal(m[3], 1);
          valid += m[2]; reactive += m[3]; const length = Math.hypot(m[0], m[1]);
          if (isCharacter && length > .0001) movedCharacters++;
          if ((c.id === 'static') || (c.id === 'animated' && !isCharacter)) maximumStatic = Math.max(maximumStatic, length);
          if (c.wrong) wrongMaximum = Math.max(wrongMaximum, length);
        }
        assert.ok(characters.length > 32 && others.length > 32); if (c.id === 'static' || c.id === 'animated') assert.ok(maximumStatic < .001);
        if (c.id === 'animated') assert.ok(movedCharacters > 16); if (c.wrong) assert.ok(wrongMaximum > .1);
        let maximumReferenceError = 0, maximumReferenceQuantizationUnits = 0, referenceCount = 0;
        if (!c.invalidAll && !c.invalidCharacter && !c.wrong) for (const list of [characters, others]) for (let j = 0; j < Math.min(32, list.length); j++) {
          const i = list[Math.floor(j * list.length / Math.min(32, list.length))], x = i % W, y = Math.floor(i / W);
          const lens = [4, 6].map(k => decodeHalf(raw[3].readUInt16LE(i * 8 + k))), ray = cameraRay(x, y, lens, scene), depth = raw[0].readFloatLE(i * 16 + 12);
          const point = ray.origin.map((v, k) => v + ray.direction[k] * depth);
          const isCharacter = characters.includes(i);
          const correspondence = isCharacter ? previousCharacterPoint(current, c.pose, ray.origin, ray.direction) : null;
          if (isCharacter) { assert.ok(correspondence); assert.ok(Math.abs(correspondence.distance - depth) < .0001); }
          const expected = opticalSurfaceMotion({ point, previousPoint: correspondence?.point ?? point, direction: ray.direction, currentCamera: baseCamera, previousCamera: camera, sky: depth < 0 });
          if (!expected) { assert.equal(decodeHalf(raw[4].readUInt16LE(i * 8 + 4)), 0); continue; }
          const actual = [0, 1].map(k => decodeHalf(raw[4].readUInt16LE(i * 8 + k * 2)));
          const error = Math.max(...actual.map((v, k) => Math.abs(v - expected[k])));
          const quantizationUnits = Math.max(...actual.map((v, k) => Math.abs(v - expected[k]) / (.002 + motionHalfStep(expected[k]))));
          maximumReferenceError = Math.max(maximumReferenceError, error); maximumReferenceQuantizationUnits = Math.max(maximumReferenceQuantizationUnits, quantizationUnits); referenceCount++;
          referenceRows.push({ case: c.id, pixel: i, character: isCharacter, expected, actual, error, quantizationUnits });
        }
        assert.ok(maximumReferenceQuantizationUnits <= 1, `${c.id}: ${maximumReferenceError}px / ${maximumReferenceQuantizationUnits} format units`);
        receipts.push({ id: c.id, characters: characters.length, valid, reactive, unprojectable, movedCharacters, maximumStatic, wrongMaximum, referenceCount, maximumReferenceError, maximumReferenceQuantizationUnits });
      }
      await save('reference-rows.json', JSON.stringify(referenceRows));
      assert.equal(await device.popErrorScope(), null); assert.deepEqual(errors, []);
      return { executionPassed: true, size: [W, H], receipts, topologyId: packet.topologyId, previousPacketBytes: packet.data.byteLength, previousUpdateBytes: packet.uploadBytes,
        motionBytesPerPixel: 8, characterTriangles: current.triangleCount, errors, qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
        scope: 'Actual full-mesh sampled primary with separate surface-motion validity/reactivity; CPU indexed previous-pose and camera controls. Not a complete optical history/denoiser, occlusion gate, focus/post integration, native GPU or FPS acceptance.' };
    } catch (error) { failure = error; throw error; }
    finally {
      const cleanup = []; for (const r of resources) try { r.destroy(); } catch (e) { cleanup.push(e); } closing = true; let timer;
      try { device.destroy(); await Promise.race([device.lost, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Motion fixture destruction deadline')), 2000); })]); }
      catch (e) { cleanup.push(e); } finally { clearTimeout(timer); }
      if (cleanup.length) throw new AggregateError(failure ? [failure, ...cleanup] : cleanup, 'Motion fixture cleanup failed');
    }
  });
  await writeFile(join(output, 'report.json'), JSON.stringify({ ...report, pins }, null, 2), { flag: 'wx' }); console.log(JSON.stringify(report));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
