import { createSpecularSkyDemandWGSL } from '../shaders/webgpu/specular-sky-demand.mjs';

export async function prepareSpecularSkyDemand({ device, header, selectModule, assertOpen = () => {} }) {
  if (typeof selectModule !== 'function') throw TypeError('Sky demand shared module selector required');
  const sources = createSpecularSkyDemandWGSL(header);
  const result = {};
  for (const [name, entryPoint] of [['classify', 'specularSkyDemandClassifyMain'], ['finalize', 'specularSkyDemandFinalizeMain']]) {
    assertOpen();
    const module = device.createShaderModule({ label: entryPoint, code: selectModule(sources[name], entryPoint) });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter(message => message.type === 'error');
    if (errors.length) throw Error(errors.map(message => message.message).join('\n'));
    assertOpen();
    result[name] = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } });
    assertOpen();
  }
  return Object.freeze(result);
}

/** Same-frame admission only. This does not schedule an atmosphere producer or
 * certify profitability. The caller owns the matching scene/view generation. */
export function createSpecularSkyDemandOwner({ device, runtime, maxViews = 3 }) {
  if (!device?.queue?.onSubmittedWorkDone || !runtime?.classify || !runtime?.finalize
      || !Number.isSafeInteger(maxViews) || maxViews < 1 || maxViews > 8) throw TypeError('Sky demand runtime/views');
  const views = new Map(), retired = [], used = new Set(), retirements = new Set();
  let frame = 0, frameEncoder = null, frameState = 'empty', retiredInFlight = 0;
  let closed = false, disposed = false, disposal = null;
  const destroy = entry => { entry.config.destroy(); entry.counters.destroy(); entry.control.destroy(); };
  const open = () => { if (closed) throw Error('Sky demand owner closed'); };
  const empty = device.createBindGroup({ layout: runtime.finalize.getBindGroupLayout(1), entries: [] });

  function beginFrame() {
    open();
    if (frameState === 'encoding') throw Error('Sky demand encoder must submit or abort before next frame');
    if (frame === 0xffffffff) throw Error('Sky demand generation exhausted');
    frame++; frameEncoder = null; frameState = 'empty'; used.clear();
  }

  function encode({ encoder, slot, uniform, hit0, hit1, hit2, width, height, minEligible }) {
    open();
    if (!frame || !encoder || !uniform || !hit0 || !hit1 || !hit2
        || !Number.isSafeInteger(slot) || slot < 0 || slot >= maxViews
        || ![width, height].every(n => Number.isSafeInteger(n) && n >= 1 && n <= 16384)
        || !Number.isSafeInteger(minEligible) || minEligible < 1 || minEligible > 0xffffffff)
      throw TypeError('Sky demand view/config');
    if (used.has(slot) || frameEncoder && frameEncoder !== encoder
        || frameState === 'submitted' || frameState === 'aborted') throw Error('Sky demand frame/view reused');
    for (const previous of used) if (views.get(previous)?.uniform === uniform)
      throw Error('Sky demand views require distinct immutable uniform buffers');
    const maxGroups = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
    if (Math.ceil(width / 8) > maxGroups || Math.ceil(height / 8) > maxGroups) throw RangeError('Sky demand grid limit');
    let entry = views.get(slot);
    const changed = !entry || entry.uniform !== uniform || entry.hit0 !== hit0 || entry.hit1 !== hit1 || entry.hit2 !== hit2
      || entry.width !== width || entry.height !== height || entry.minEligible !== minEligible;
    if (changed) {
      if (retired.length + retiredInFlight >= maxViews * 4) throw Error('Sky demand retirement required');
      const made = [];
      const buffer = descriptor => { const resource = device.createBuffer(descriptor); made.push(resource); return resource; };
      try {
        const config = buffer({ label: 'specular-sky-demand-config', size: 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const counters = buffer({ label: 'specular-sky-demand-counts', size: 16,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        const control = buffer({ label: 'specular-sky-demand-control', size: 32,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.UNIFORM | GPUBufferUsage.INDIRECT
            | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        const group = (pipeline, index, entries) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(index), entries });
        const common = [{ binding: 0, resource: { buffer: counters } }, { binding: 1, resource: { buffer: config } }];
        const next = { uniform, hit0, hit1, hit2, width, height, minEligible, config, counters, control,
          classifyGroups: [group(runtime.classify, 0, [{ binding: 0, resource: { buffer: uniform } }]),
            group(runtime.classify, 1, [hit0, hit1, hit2].map((resource, binding) => ({ binding, resource }))),
            group(runtime.classify, 2, common)],
          finalizeGroups: [group(runtime.finalize, 0, [{ binding: 0, resource: { buffer: uniform } }]), empty,
            group(runtime.finalize, 2, [...common, { binding: 2, resource: { buffer: control } }])] };
        if (entry) retired.push(entry);
        views.set(slot, next); entry = next;
      } catch (error) { for (const resource of made) resource.destroy(); throw error; }
    }
    // Reset BOTH outputs: an omitted classifier/finalizer must not expose the
    // previous frame's positive certificate or indirect dispatch arguments.
    used.add(slot); frameEncoder = encoder; frameState = 'encoding';
    device.queue.writeBuffer(entry.config, 0, new Uint32Array([width, height, minEligible, frame]));
    encoder.clearBuffer(entry.counters); encoder.clearBuffer(entry.control);
    for (const [name, groups, grid] of [
      ['classify', entry.classifyGroups, [Math.ceil(width / 8), Math.ceil(height / 8), 1]],
      ['finalize', entry.finalizeGroups, [1, 1, 1]],
    ]) {
      const pass = encoder.beginComputePass({ label: 'specular-sky-demand-' + name });
      try {
        pass.setPipeline(runtime[name]);
        groups.forEach((group, index) => pass.setBindGroup(index, group));
        pass.dispatchWorkgroups(...grid);
      } finally { pass.end(); }
    }
    const epoch = frame; let finished = false;
    return Object.freeze({ control: entry.control, generation: epoch, indirectOffset: 16,
      dispatchLut(pass) {
        open();
        if (finished || epoch !== frame || frameState !== 'encoding') throw Error('Stale sky demand lease');
        pass.dispatchWorkgroupsIndirect(entry.control, 16);
      },
      finish() { finished = true; },
    });
  }

  async function retire() {
    open();
    const batch = retired.splice(0);
    retiredInFlight += batch.length;
    const operation = (async () => {
      try { await device.queue.onSubmittedWorkDone(); }
      catch (error) { retired.unshift(...batch); throw error; }
      finally { retiredInFlight -= batch.length; }
      for (const entry of batch) destroy(entry);
    })();
    retirements.add(operation);
    try { await operation; } finally { retirements.delete(operation); }
  }

  function dispose() {
    if (disposed) return Promise.resolve();
    if (disposal) return disposal;
    if (frameState === 'encoding') return Promise.reject(Error('Submit or abort sky demand encoder before disposal'));
    closed = true;
    disposal = (async () => {
      await Promise.allSettled([...retirements]);
      await device.queue.onSubmittedWorkDone();
      for (const entry of views.values()) destroy(entry);
      for (const entry of retired) destroy(entry);
      views.clear(); retired.length = 0; used.clear(); disposed = true;
    })().finally(() => { disposal = null; });
    return disposal;
  }
  return Object.freeze({ beginFrame, encode, retire, dispose,
    afterSubmit(encoder) {
      open();
      if (encoder !== frameEncoder || frameState !== 'encoding') throw Error('Sky demand submission identity');
      frameState = 'submitted';
    },
    abort(encoder) {
      // Aborting transfers the obligation to NEVER submit this encoder to caller.
      if (encoder !== frameEncoder || frameState !== 'encoding') throw Error('Sky demand abort identity');
      frameState = 'aborted';
    },
    getStatus: () => Object.freeze({ frame, views: views.size, retired: retired.length, closed, disposed }) });
}
