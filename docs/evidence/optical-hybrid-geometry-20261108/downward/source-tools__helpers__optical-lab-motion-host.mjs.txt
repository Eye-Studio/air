import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';
import { createOpticalEvidenceReader } from './optical-evidence-reader.mjs';
import { withCharacterBvhVisibility } from '../../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalCentralGuide } from '../../shaders/webgpu/optical-central-guide.mjs';
import { createWebGPUApertureTransport } from '../../rhi/webgpu-aperture-transport.mjs';
import { createWebGPUOpticalCharacterInputs } from '../../rhi/webgpu-optical-character-inputs.mjs';
import { createCharacterOpticalPoseHistory } from '../../engine/character/optical-pose-history.mjs';
import { packAperturePixelFrame } from '../../engine/render/aperture-pixel-samples.mjs';

const W = 512, H = 320;
const sha = b => createHash('sha256').update(b).digest('hex');
const asBytes = value => typeof value === 'string' ? Buffer.from(value)
  : Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength ?? value.length);

/** Standalone QA host, not an ordinary render route. Caller owns submission,
 * validation scopes and device. Await ticket.afterSubmit() before reuse; all
 * returned textures are borrowed until the next encode or disposal. */
export async function createOpticalLabMotionHost({ device, save, indices, vertexCount }) {
  assert.equal(typeof save, 'function'); assert.equal(typeof device?.queue?.onSubmittedWorkDone, 'function');
  assert.ok(indices instanceof Uint32Array && indices.buffer instanceof ArrayBuffer);
  assert.equal(vertexCount, 65691);
  indices = new Uint32Array(indices);
  const saved = async (name, value) => save(`motion-host-${name}`, asBytes(value));
  const archive = await createOpticalEvidenceReader(new URL('../../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
  await saved('input-index.json', archive.indexBytes);
  const input = async name => { const raw = await archive.readArtifact(name); await saved(`input-${name}`, raw); return raw; };
  const retained = JSON.parse(await input('report.json'));
  assert.equal(retained.executionPassed, true); assert.deepEqual(retained.errors, []);
  assert.equal(retained.frames, 64); assert.equal(retained.width, W); assert.equal(retained.height, H);
  const sourcePaths = ['tools/helpers/optical-lab-motion-host.mjs', 'tools/helpers/optical-evidence-reader.mjs',
    'rhi/webgpu-aperture-transport.mjs', 'rhi/webgpu-optical-character-inputs.mjs',
    'engine/character/optical-pose-history.mjs', 'engine/character/previous-geometry.mjs',
    'engine/character/shadow-bvh.mjs', 'tools/helpers/optical-lab-motion-frames.mjs',
    'engine/render/optical-motion-frame.mjs', 'engine/render/aperture-pixel-samples.mjs',
    'shaders/webgpu/aperture-transport-graph.mjs', 'shaders/webgpu/optical-central-guide.mjs',
    'shaders/webgpu/optical-primary-motion.mjs', 'shaders/webgpu/aperture-lens-state.mjs',
    'shaders/webgpu/character-bvh-visibility.mjs'];
  for (const path of sourcePaths) await saved('source-' + path.replaceAll('/', '__') + '.txt',
    await readFile(new URL('../../' + path, import.meta.url)));
  const topology = await input('input-indices.bin'); assert.equal(topology.length, indices.byteLength);
  for (let i = 0; i < indices.length; i++) assert.equal(indices[i], topology.readUInt32LE(i * 4));
  const initialUniform = await input('frame1-uniform.bin'), initialBvh = await input('frame1-bvh.bin');
  assert.equal(initialUniform.length, 512);
  assert.equal(initialUniform.readFloatLE(0), W); assert.equal(initialUniform.readFloatLE(4), H);
  const sceneBytes = new Map();
  for (const b of [1, 6, 12]) sceneBytes.set(b, await input(`executed-binding${b}.bin`));
  for (const b of [16, 17]) sceneBytes.set(b, await input(`input-input-scene-binding${b}.bin`));
  const dummyData = await input('input-input-dummy-texture.bin'); assert.equal(dummyData.length, 4);
  const images = [];
  for (const [binding, name] of [[8, 'input-texture-color.png'], [9, 'input-texture-normal.png'],
    [11, 'input-texture-roughness.png'], [13, 'lab-texture13.png'], [14, 'lab-texture14.jpg']]) {
    const raw = await input(name);
    images.push({ binding, image: name.endsWith('.jpg') ? jpeg.decode(raw, { useTArray: true }) : PNG.sync.read(raw) });
  }
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
  const params = Object.freeze({ maxSpheres: 32, worldGeometry: false, primaryWater: false,
    primarySkyDeferred: false, cloudTransport: false, lineLighting: true });
  const owned = new Set(); const own = resource => (owned.add(resource), resource);
  let transport, inputs, history, pending = null, closed = false, lost = false, failure = null;
  let submittedFrames = 0, lastBvhSha256 = null, lastGeneration = 0, latestGeneration = 0, compileMs = null;
  device.lost.then(() => { lost = true; }, () => {});
  const live = () => { if (closed || lost || failure) throw Error('Optical Lab motion host unavailable'); };
  const buffer = (value, usage) => {
    const b = own(device.createBuffer({ size: typeof value === 'number' ? value : value.byteLength, usage }));
    if (typeof value !== 'number') device.queue.writeBuffer(b, 0, value); return b;
  };
  const ub = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
  async function dispose() {
    closed = true; const errors = [];
    if (pending?.state === 'encoded') try { pending.ticket.discard(); } catch (e) { errors.push(e); }
    if (pending?.completion) try { await pending.completion; } catch (e) { errors.push(e); }
    // Even a discarded encode has queued writeBuffer work. Never free on a
    // failed fence; caller can destroy the device and retry after actual loss.
    if (!lost) try { await device.queue.onSubmittedWorkDone(); } catch (e) { errors.push(e); }
    if (errors.length && !lost) throw new AggregateError(errors, 'Motion host fence/retirement failed');
    for (const child of [inputs, transport]) try { await child?.dispose(); } catch (e) { errors.push(e); }
    try { history?.dispose(); } catch (e) { errors.push(e); }
    for (const resource of owned) try { resource.destroy(); owned.delete(resource); } catch (e) { errors.push(e); }
    if (errors.length) throw new AggregateError(errors, 'Motion host cleanup failed');
  }
  try {
    const buffers = new Map([...sceneBytes].map(([b, data]) => [b, buffer(data, storage)]));
    buffers.set(0, buffer(initialUniform, ub)); buffers.set(7, buffer(initialBvh, storage));
    const views = new Map();
    for (const { binding, image } of images) {
      const t = own(device.createTexture({ size: [image.width, image.height], format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
      const data = Buffer.alloc(image.width * image.height * 4);
      for (let y = 0; y < image.height; y++) data.set(image.data.subarray((image.height - y - 1) * image.width * 4,
        (image.height - y) * image.width * 4), y * image.width * 4);
      device.queue.writeTexture({ texture: t }, data, { bytesPerRow: image.width * 4 }, [image.width, image.height]);
      views.set(binding, t.createView());
    }
    const dummy = own(device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
    device.queue.writeTexture({ texture: dummy }, dummyData, { bytesPerRow: 4 }, [1, 1]);
    const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const sceneLayout = device.createBindGroupLayout({ entries: Array.from({ length: 18 }, (_, binding) => ({ binding,
      visibility: GPUShaderStage.COMPUTE, ...(buffers.has(binding) ? { buffer: { type: binding === 0 ? 'uniform' : 'read-only-storage' } }
        : binding === 2 ? { sampler: { type: 'filtering' } } : { texture: { sampleType: 'float' } }) })) });
    const sceneEntries = new Map(Array.from({ length: 18 }, (_, binding) => [binding,
      buffers.has(binding) ? Object.freeze({ buffer: buffers.get(binding) }) : binding === 2 ? sampler : views.get(binding) ?? dummy.createView()]));
    const sceneGroup = device.createBindGroup({ layout: sceneLayout,
      entries: [...sceneEntries].map(([binding, resource]) => ({ binding, resource })) });
    const texture = format => own(device.createTexture({ size: [W, H], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST }));
    const primary = Object.freeze(['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture));
    const colors = Object.fromEntries(['lit', 'temp', 'scratch'].map(k => [k, texture('rgba16float')]));
    const motion = texture('rgba16float'), guide = texture('rgba32float');
    const demand = own(device.createTexture({ size: [W / 8, H / 8], format: 'r32uint',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
    const all = new Uint32Array(W * H / 64).fill(1);
    device.queue.writeTexture({ texture: demand }, all, { bytesPerRow: W / 8 * 4 }, [W / 8, H / 8]); await saved('demand.bin', all);
    const sequenceBuffer = buffer(16, ub), fullTile = buffer(new Uint32Array([0, 0, W, H]), ub);
    const tiles = [];
    for (let y = 0; y < H; y += 128) for (let x = 0; x < W; x += 128) {
      const tile = [x, y, Math.min(128, W - x), Math.min(128, H - y)];
      tiles.push({ tile, tileBuffer: buffer(new Uint32Array(tile), ub) });
    }
    await saved('tiles.json', JSON.stringify(tiles.map(v => v.tile)));
    transport = createWebGPUApertureTransport({ device, h, params, sceneLayout, capacity: [128, 128],
      maxTiles: 1, bindingCache: true, features: { reflections: true, glossy: true },
      saveSource: (name, code) => saved(name + '.wgsl', code) });
    assert.equal(await transport.prepare({ enabled: true }), true);
    history = createCharacterOpticalPoseHistory({ indices, vertexCount }); history.prepare({ enabled: true });
    inputs = createWebGPUOpticalCharacterInputs({ device }); await inputs.prepare({ enabled: true });
    const code = createOpticalCentralGuide({ h, params }); await saved('central-guide.wgsl', code);
    const formats = [...primary.map(t => t.format), motion.format, guide.format];
    const g1 = device.createBindGroupLayout({ entries: formats.map((format, binding) => ({ binding,
      visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } })) });
    const group1 = device.createBindGroup({ layout: g1, entries: [...primary, motion, guide].map((t, binding) => ({ binding, resource: t.createView() })) });
    const g2 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] });
    const group2 = device.createBindGroup({ layout: g2, entries: [{ binding: 0, resource: { buffer: sequenceBuffer } }, { binding: 1, resource: demand.createView() }] });
    const g3 = device.createBindGroupLayout({ entries: [0, 1, 2].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE,
      buffer: { type: binding === 2 ? 'read-only-storage' : 'uniform' } })) });
    const start = performance.now(), module = device.createShaderModule({ code, label: 'Lab central motion guide' });
    const messages = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
    if (messages.length) throw Error(messages.map(m => m.message).join('\n'));
    const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, g1, g2, g3] }),
      compute: { module, entryPoint: 'apertureVisibilityMain' } });
    compileMs = performance.now() - start;

    function encodeFrame({ encoder, frame }) {
      live(); if (pending) throw Error('Await submitted frame fence or discard before encoding');
      assert.equal(typeof encoder?.beginComputePass, 'function');
      assert.ok(Number.isInteger(frame?.frame) && frame.frame > lastGeneration && frame.frame <= 64);
      const generation = frame.frame;
      assert.equal(frame.uniform?.byteLength, 512); assert.equal(typeof frame.buildBvh, 'function');
      const uniform = Buffer.from(frame.uniform), bvh = frame.buildBvh();
      assert.equal(uniform.readFloatLE(0), W); assert.equal(uniform.readFloatLE(4), H); assert.equal(uniform.readFloatLE(8), 0);
      assert.ok(bvh instanceof Float32Array && bvh.buffer instanceof ArrayBuffer && bvh.every(Number.isFinite));
      assert.equal(bvh.byteLength, initialBvh.length);
      assert.equal(uniform.readFloatLE(98 * 4), initialUniform.readFloatLE(98 * 4));
      assert.equal(uniform.readFloatLE(99 * 4), initialUniform.readFloatLE(99 * 4));
      const pose = history.snapshot({ positions: frame.positions, modelMatrix: frame.model,
        renderOrigin: { x: 0, y: 0, z: 0 }, generation });
      let inputTicket;
      try {
        inputTicket = inputs.stage({ encoder, pose, staticWorld: true, spheres: true });
        device.queue.writeBuffer(buffers.get(0), 0, uniform); device.queue.writeBuffer(buffers.get(7), 0, bvh);
        lastBvhSha256 = sha(asBytes(bvh));
        latestGeneration = generation;
        device.queue.writeBuffer(sequenceBuffer, 0, packAperturePixelFrame({ sampleIndex: generation - 1, count: 64, seed: 0, enabled: true }));
        const common = { encoder, sceneGroup, primary, demand, sequenceBuffer,
          primaryOwner: 'ray-aperture', lateRaster: false, center: true };
        const primaryTicket = transport.encodePrimary({ ...common, tileBuffer: fullTile });
        let raw;
        for (const tile of tiles) raw = transport.encodeSample({ ...common, colors, ...tile, primaryTicket });
        const group3 = device.createBindGroup({ layout: g3, entries: [fullTile, inputTicket.guidePolicyBuffer,
          inputTicket.previousGeometryBuffer].map((b, binding) => ({ binding, resource: { buffer: b } })) });
        const pass = encoder.beginComputePass({ label: 'Lab central guide after sharp transport' });
        try {
          pass.setPipeline(pipeline);
          for (const [i, group] of [sceneGroup, group1, group2, group3].entries()) pass.setBindGroup(i, group);
          pass.dispatchWorkgroups(W / 8, H / 8);
        } finally { pass.end(); }
        const state = { state: 'encoded', completion: null, ticket: null };
        const check = () => { if (pending !== state || state.state !== 'encoded') throw Error('Stale motion host ticket'); };
        const ticket = Object.freeze({ sceneGroup, sceneEntries: new Map(sceneEntries), sceneBuffers: new Map(buffers),
          primary, raw, motion, guide,
          afterSubmit() {
            check(); state.state = 'submitted';
            state.completion = (async () => {
              try {
                const fence = inputTicket.afterSubmit(encoder);
                pose.commit(); lastGeneration = generation; submittedFrames++;
                await Promise.all([fence, device.queue.onSubmittedWorkDone()]);
                if (pending === state) pending = null;
              } catch (error) { failure = error; throw error; }
            })();
            state.completion.catch(() => {}); return state.completion;
          },
          discard() { check(); inputTicket.discard(); pose.discard(); pending = null; }
        });
        state.ticket = ticket; pending = state; return ticket;
      } catch (error) {
        // Caller must abandon this encoder; partial command streams never submit.
        const cleanup = [];
        try { inputTicket?.discard(); } catch (e) { cleanup.push(e); }
        try { pose.discard(); } catch (e) { cleanup.push(e); }
        failure = error;
        if (cleanup.length) throw new AggregateError([error, ...cleanup], 'Motion host encode cleanup');
        throw error;
      }
    }
    return Object.freeze({ h, params, sceneLayout, encodeFrame, dispose,
      getStatus: () => ({ closed, lost, failed: !!failure, pending: !!pending, submittedFrames, lastGeneration,
        lastBvhSha256, latestBvhSha256: lastBvhSha256, latestGeneration,
        centralGuideCompileMs: compileMs, resources: owned.size, transport: transport.getStatus(), inputs: inputs.getStatus(),
        pose: history.getStatus(), submissionValidation: 'caller-owned-not-observed', ordinaryAccepted: false }) });
  } catch (error) {
    try { await dispose(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'Motion host initialization cleanup'); }
    throw error;
  }
}
