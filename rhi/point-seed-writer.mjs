/** Borrowed scene buffers/target; owned bounded per-view plan buffers only.
 * Caller submits OR discards the encoder before finishFrame. Never waits for
 * GPU completion in a frame; disposal fences the last submitted use. */
export async function createPointSeedWriter(device, { code, maxViews = 3, signal, pipelineCache = null } = {}) {
  if (signal?.aborted) throw Error('Point seed writer initialization aborted');
  if (typeof code !== 'string' || !code || code.length > 65536 || !Number.isInteger(maxViews) || maxViews < 1 || maxViews > 8)
    throw Error('Point seed writer contract');
  if (pipelineCache !== null && typeof pipelineCache.getCompute !== 'function') throw TypeError('Point seed pipeline cache');
  const sceneDescriptor = { entries: [
    { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 496 } },
    { binding: 18, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 64 } },
  ] };
  const targetDescriptor = { entries: [
    { binding: 0, visibility: 4, storageTexture: { access: 'write-only', format: 'rgba32float', viewDimension: '2d' } },
    { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 80 } },
  ] };
  const sceneLayout = device.createBindGroupLayout(sceneDescriptor), targetLayout = device.createBindGroupLayout(targetDescriptor);
  const pipeline = pipelineCache ? await pipelineCache.getCompute(device, { code, entryPoint: 'pointSeedMain',
    bindGroups: [sceneDescriptor, targetDescriptor], assertOpen() { if (signal?.aborted) throw Error('Point seed writer initialization aborted'); } })
    : await device.createComputePipelineAsync({ label: 'point-seed-writer',
      layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, targetLayout] }),
      compute: { module: device.createShaderModule({ label: 'point-seed-writer', code }), entryPoint: 'pointSeedMain' } });
  if (signal?.aborted) throw Error('Point seed writer initialization aborted');
  const slots = [];
  try {
    for (let i = 0; i < maxViews; i++) slots.push({ buffer: device.createBuffer({ label: 'point-seed-plan-' + i, size: 16384, usage: 128 | 8 }), cache: null });
  } catch (error) { for (const slot of slots) slot.buffer.destroy(); throw error; }
  let closed = false, disposing = null, encoding = null, nextSlot = 0;
  const idle = () => { if (closed) throw Error('Point seed writer closed'); if (encoding) throw Error('Point seed writer requires idle encoder'); };
  function encodeView({ encoder, source, prepared, inputs, uniformBuffer, reliefBuffer, target, width, height } = {}) {
    if (closed || !encoding || encoder !== encoding) throw Error('Point seed writer encoder mismatch');
    if (nextSlot >= slots.length) throw Error('Point seed writer view budget');
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= (device.limits?.maxTextureDimension2D ?? 8192))
      || target?.width !== width || target?.height !== height || target?.format !== 'rgba32float' || !(target?.usage & 8))
      throw Error('Point seed writer rgba32float storage target');
    if (uniformBuffer?.size !== 496 || !(uniformBuffer?.usage & 64) || !reliefBuffer || reliefBuffer.size < 64
      || reliefBuffer.size % 4 || !(reliefBuffer?.usage & 128)
      || reliefBuffer.size > (device.limits?.maxStorageBufferBindingSize ?? 128 * 1024 * 1024)) throw Error('Point seed writer source buffers');
    const packet = source?.packPrepared?.(prepared, inputs) ?? null;
    if (packet && (!(packet.data instanceof Uint8Array) || packet.data.length < 80 || packet.data.length > 16384
      || packet.data.length % 16 || packet.width !== width || packet.height !== height)) throw Error('Point seed writer plan packet');
    const slot = slots[nextSlot++];
    // Zero phase mask guarantees every pixel becomes UNKNOWN, including when a
    // previous frame had a valid plan. Never leave stale target coverage behind.
    const bytes = packet?.data ?? new Uint8Array(80);
    device.queue.writeBuffer(slot.buffer, 0, bytes);
    if (!slot.cache || slot.cache.uniform !== uniformBuffer || slot.cache.relief !== reliefBuffer || slot.cache.target !== target) {
      slot.cache = { uniform: uniformBuffer, relief: reliefBuffer, target,
        scene: device.createBindGroup({ layout: sceneLayout, entries: [
          { binding: 2, resource: { buffer: uniformBuffer } }, { binding: 18, resource: { buffer: reliefBuffer } },
        ] }),
        output: device.createBindGroup({ layout: targetLayout, entries: [
          { binding: 0, resource: target.createView() }, { binding: 1, resource: { buffer: slot.buffer } },
        ] }),
      };
    }
    const pass = encoder.beginComputePass({ label: 'point-seed-writer' });
    pass.setPipeline(pipeline); pass.setBindGroup(0, slot.cache.scene); pass.setBindGroup(1, slot.cache.output);
    pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8)); pass.end();
    return { planMatched: !!packet, slot: nextSlot - 1 };
  }
  return Object.freeze({ encodeView,
    beginFrame(encoder) { idle(); if (!encoder) throw Error('Point seed writer encoder required'); encoding = encoder; nextSlot = 0; },
    finishFrame(encoder) { if (closed || encoder !== encoding || !encoding) throw Error('Point seed writer frame mismatch'); encoding = null; },
    dispose() {
      if (disposing) return disposing;
      idle(); closed = true;
      disposing = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).catch(() => {}).then(() => {
        for (const slot of slots) { slot.cache = null; slot.buffer.destroy(); }
      });
      return disposing;
    },
  });
}
