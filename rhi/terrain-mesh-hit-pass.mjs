import { packTerrainResidentView } from './terrain-resident-view.mjs';

const publications = new WeakMap();
export function readTerrainMeshHitOutput(publication, { device, encoder } = {}) {
  const binding = publications.get(publication);
  if (!binding || binding.device !== device || binding.encoder !== encoder || binding.slot.state !== 'encoding'
      || binding.slot.publication !== publication) throw Error('Terrain hit output is stale or belongs to another frame/device');
  const { slot } = binding;
  return Object.freeze({ texture: slot.hit, view: slot.hitView, width: slot.width, height: slot.height,
    format: 'rgba32float', missDistance: 0 });
}

/** Primary pinhole terrain candidate only: no global/object/material replacement.
 * Encode all consumers on the SAME encoder. After queue.submit call submitted()
 * immediately; abort() is permitted only for an encoder that will be discarded.
 * Projection options and opaque canonical camera uniforms must describe one view.
 */
export async function createTerrainMeshHitPass({ device, wgsl, cameraByteLength,
  maxFrames = 3, maxViews = 2, maxBytes = 128 * 1024 * 1024 } = {}) {
  if (!device || typeof device.queue?.onSubmittedWorkDone !== 'function'
      || typeof wgsl !== 'string' || !wgsl.includes('terrainView.cameraOffset.xyz')
      || !Number.isSafeInteger(cameraByteLength) || cameraByteLength < 16 || cameraByteLength % 16
      || cameraByteLength > device.limits.maxUniformBufferBindingSize
      || !Number.isSafeInteger(maxFrames) || maxFrames < 1 || maxFrames > 8
      || !Number.isSafeInteger(maxViews) || maxViews < 1 || maxViews > 4
      || !Number.isSafeInteger(maxBytes) || maxBytes < 20) throw TypeError('Terrain hit pass options/device/layout');
  const layout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', minBindingSize: 96 } },
    { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage', minBindingSize: 48 } },
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', minBindingSize: cameraByteLength } },
  ] });
  const module = device.createShaderModule({ label: 'terrain-analytic-primary-hit', code: wgsl });
  const errors = (await module.getCompilationInfo()).messages.filter(value => value.type === 'error');
  if (errors.length) throw Error(errors.map(value => value.message).join('\n'));
  const pipeline = await device.createRenderPipelineAsync({ label: 'terrain-analytic-primary-hit',
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'terrainMeshVertex' },
    fragment: { module, entryPoint: 'terrainMeshFragment', targets: [{ format: 'rgba32float' }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater' } });
  const slots = new Set(), frames = new Map(), jobs = new Set(), failures = [], usedEncoders = new WeakSet();
  let closed = false, bytes = 0, targetAllocations = 0, uniformAllocations = 0;
  function destroySlot(slot) {
    slot.hit?.destroy(); slot.depth?.destroy();
    for (const pair of slot.uniforms) { pair.view.destroy(); pair.camera.destroy(); }
    bytes -= slot.bytes; slots.delete(slot); slot.state = 'destroyed';
  }
  function available() { if (closed) throw Error('Terrain hit pass disposed'); }
  function reserve(size) {
    if (size > maxBytes - bytes) throw RangeError('Terrain hit pass resident byte budget');
  }
  function acquireSlot(encoder, width, height) {
    let slot = [...slots].find(value => value.state === 'free' && value.width === width && value.height === height);
    if (!slot) {
      const reusable = [...slots].find(value => value.state === 'free');
      if (reusable) destroySlot(reusable);
      if (slots.size >= maxFrames) throw Error('Terrain hit pass frame capacity; wait for GPU completion');
      const size = width * height * 20;
      reserve(size);
      slot = { width, height, bytes: size, uniforms: [], leases: [], views: 0, state: 'encoding' };
      try {
        slot.hit = device.createTexture({ label: 'terrain-primary-hit', size: [width, height], format: 'rgba32float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
        slot.depth = device.createTexture({ label: 'terrain-primary-depth', size: [width, height], format: 'depth32float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT });
        slot.hitView = slot.hit.createView(); slot.depthView = slot.depth.createView();
      } catch (error) { slot.hit?.destroy(); slot.depth?.destroy(); throw error; }
      slots.add(slot); bytes += size; targetAllocations++;
    }
    slot.state = 'encoding'; slot.views = 0; slot.leases = []; slot.rectangles = [];
    slot.publication = Object.freeze({ kind: 'terrain-primary-candidate' });
    publications.set(slot.publication, { device, encoder, slot });
    frames.set(encoder, slot); usedEncoders.add(encoder);
    return slot;
  }
  function releaseLeases(slot, completion) {
    for (const lease of slot.leases) lease.release(completion);
    slot.leases = [];
  }
  function abort(encoder) {
    const slot = frames.get(encoder);
    if (!slot) return;
    if (slot.state !== 'encoding') throw Error('Cannot abort submitted terrain commands');
    releaseLeases(slot, Promise.resolve()); frames.delete(encoder); slot.state = 'free';
  }
  return Object.freeze({
    encode(encoder, source, { projectionOptions, cameraUniforms } = {}) {
      available();
      if (!encoder || typeof encoder.beginRenderPass !== 'function') throw TypeError('Terrain hit command encoder');
      let slot = frames.get(encoder), lease;
      try {
        if ((!slot && usedEncoders.has(encoder)) || (slot && slot.state !== 'encoding')) throw Error('Terrain encoder already submitted/discarded');
        if (!(cameraUniforms instanceof Float32Array) || cameraUniforms.byteLength !== cameraByteLength
            || !cameraUniforms.every(Number.isFinite) || projectionOptions?.depthMode !== 'reverse') {
          throw TypeError('Terrain hit canonical camera layout or reverse projection');
        }
        lease = source.acquire();
        if (!lease) throw Error('No published terrain mesh');
        const packed = packTerrainResidentView({ ...projectionOptions, renderOrigin: lease.metadata.renderOrigin });
        const { framebufferWidth: width, framebufferHeight: height } = projectionOptions.view;
        if (width > device.limits.maxTextureDimension2D || height > device.limits.maxTextureDimension2D) throw RangeError('Terrain hit texture dimensions');
        if (slot && (slot.width !== width || slot.height !== height)) throw Error('Terrain frame target dimensions changed');
        if (!slot) slot = acquireSlot(encoder, width, height);
        if (slot.views >= maxViews) throw RangeError('Terrain hit view capacity');
        const rectangle = packed.projection.viewport;
        if (slot.rectangles.some(v => rectangle.x < v.x + v.width && rectangle.x + rectangle.width > v.x
            && rectangle.y < v.y + v.height && rectangle.y + rectangle.height > v.y)) {
          throw Error('Terrain hit view rectangles must not overlap');
        }
        slot.leases.push(lease); lease = null;
        let pair = slot.uniforms[slot.views];
        if (!pair) {
          const size = 96 + cameraByteLength; reserve(size);
          const buffers = [];
          try {
            for (const byteLength of [96, cameraByteLength]) buffers.push(device.createBuffer({
              label: 'terrain-primary-view', size: byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
          } catch (error) { buffers.forEach(buffer => buffer.destroy()); throw error; }
          pair = { view: buffers[0], camera: buffers[1] }; slot.uniforms.push(pair);
          slot.bytes += size; bytes += size; uniformAllocations++;
        }
        device.queue.writeBuffer(pair.view, 0, packed.uniforms);
        device.queue.writeBuffer(pair.camera, 0, cameraUniforms);
        const mesh = slot.leases.at(-1);
        const group = device.createBindGroup({ layout, entries: [
          { binding: 0, resource: { buffer: pair.view } }, { binding: 1, resource: { buffer: mesh.resource } },
          { binding: 2, resource: { buffer: pair.camera } }] });
        const loadOp = slot.views === 0 ? 'clear' : 'load';
        const pass = encoder.beginRenderPass({ label: 'terrain-primary-candidate',
          colorAttachments: [{ view: slot.hitView, loadOp, storeOp: 'store', clearValue: [0, 0, 0, 0] }],
          depthStencilAttachment: { view: slot.depthView, depthLoadOp: loadOp, depthStoreOp: 'store', depthClearValue: 0 } });
        try {
          const v = packed.projection.viewport;
          pass.setPipeline(pipeline); pass.setBindGroup(0, group);
          pass.setViewport(v.x, v.y, v.width, v.height, 0, 1); pass.setScissorRect(v.x, v.y, v.width, v.height);
          pass.draw(6, mesh.metadata.triangleCount);
        } finally { pass.end(); }
        slot.views++; slot.rectangles.push(rectangle); return slot.publication;
      } catch (error) {
        lease?.release(Promise.resolve());
        if (slot?.state === 'encoding') abort(encoder);
        // Caller MUST discard this encoder, including any earlier recorded views.
        throw error;
      }
    },
    submitted(encoder) {
      const slot = frames.get(encoder);
      if (!slot || slot.state !== 'encoding') throw Error('Unknown or already submitted terrain frame');
      slot.state = 'submitted';
      let completion;
      try { completion = device.queue.onSubmittedWorkDone(); }
      catch (error) { completion = Promise.reject(error); }
      releaseLeases(slot, completion);
      const job = Promise.resolve(completion).then(() => {
        frames.delete(encoder); slot.state = 'free'; if (closed) destroySlot(slot);
      }, error => { frames.delete(encoder); slot.state = 'quarantined'; failures.push(error); })
        .finally(() => jobs.delete(job));
      jobs.add(job); return job;
    },
    abort,
    dispose() {
      if (closed) return;
      if ([...frames.values()].some(slot => slot.state === 'encoding')) throw Error('Discard unsubmitted terrain encoders before disposal');
      closed = true; for (const slot of [...slots]) if (slot.state === 'free') destroySlot(slot);
    },
    async whenIdle() {
      while (jobs.size) await Promise.all([...jobs]);
      if (failures.length) throw new AggregateError([...failures], 'Terrain hit GPU completion failed');
      if (frames.size) throw Error('Terrain hit frames are still unsubmitted');
    },
    stats() { return Object.freeze({ closed, bytes, slots: slots.size, frames: frames.size,
      targetAllocations, uniformAllocations, failures: failures.length, jobs: jobs.size }); },
  });
}
