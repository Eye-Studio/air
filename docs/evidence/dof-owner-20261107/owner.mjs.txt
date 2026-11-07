import { planDofView } from '../engine/render/dof-view-plan.mjs';

/** Optional per-view DOF resources. Host calls afterSubmit only AFTER queue.submit,
 * or discardFrame only after abandoning that encoder. No implicit frame waits. */
export function createWebGPUDofOwner({ device, shaderFactories, maxViewBytes = 256 * 1024 ** 2,
  maxTotalBytes = 512 * 1024 ** 2, maxViews = 8 } = {}) {
  if (!device?.queue) throw TypeError('DOF requires a GPU device');
  for (const value of [maxViewBytes, maxTotalBytes, maxViews])
    if (!Number.isSafeInteger(value) || value < 1) throw RangeError('Invalid DOF ownership budget');
  let closed = false, frame = null, compilation = null, pipelines = null, sampler = null, disposal = null;
  let failure = null, retirementFailure = null, retiringBytes = 0, deviceLost = false, requested = false;
  const compiledPasses = {};
  const views = new Map(), retired = new Set(), pending = new Set(), unfenced = new Set();
  const stages = ['prefilter', 'reduce', 'gather', 'composite'].map(id => ({ id, state: 'waiting', milliseconds: null }));
  const open = () => { if (closed || deviceLost) throw Error('DOF owner disposed or device lost'); };
  const retainedBytes = () => retiringBytes + [...views.values(), ...retired].reduce((n, v) => n + v.bytes, 0);

  function destroy(bundle) {
    if (bundle.destroyed) return;
    bundle.destroyed = true;
    for (const resource of bundle.resources) {
      try { resource.destroy(); } catch (error) { retirementFailure ||= error; }
    }
  }
  function releaseBatch({ batch, bytes }) { batch.forEach(destroy); retiringBytes -= bytes; }
  device.lost?.then(() => {
    deviceLost = true;
    for (const entry of unfenced) releaseBatch(entry);
    unfenced.clear();
  }).catch(error => { retirementFailure ||= error; });
  function flushRetired() {
    if (!retired.size) return;
    const batch = [...retired]; retired.clear();
    const bytes = batch.reduce((sum, v) => sum + v.bytes, 0); retiringBytes += bytes;
    if (deviceLost) { releaseBatch({ batch, bytes }); return; }
    let fence;
    try { fence = device.queue.onSubmittedWorkDone(); } catch (error) { fence = Promise.reject(error); }
    const entry = { batch, bytes };
    const job = Promise.resolve(fence).then(() => releaseBatch(entry), error => {
      retirementFailure ||= error;
      // Failure is not proof of GPU completion. Quarantine until device loss
      // rather than destroying potentially referenced submitted resources.
      if (deviceLost) releaseBatch(entry); else unfenced.add(entry);
    }).finally(() => pending.delete(job));
    pending.add(job);
  }
  function prepare({ enabled = false } = {}) {
    open();
    requested = enabled === true;
    if (!requested) return Promise.resolve(false);
    if (compilation) return compilation;
    compilation = (async () => {
      for (const stage of stages) {
        if (closed || deviceLost || !requested) { stage.state = 'cancelled'; return false; }
        if (compiledPasses[stage.id]) { stage.state = 'ready'; continue; }
        const started = performance.now(); stage.state = 'compiling';
        try {
          const factory = shaderFactories?.[stage.id];
          if (typeof factory !== 'function') throw TypeError(`Missing DOF ${stage.id} source factory`);
          const module = device.createShaderModule({ label: `dof-${stage.id}`, code: factory() });
          const info = await module.getCompilationInfo();
          const errors = info.messages.filter(m => m.type === 'error');
          if (errors.length) throw Error(errors.map(m => m.message).join('\n'));
          if (closed || deviceLost || !requested) { stage.state = 'cancelled'; return false; }
          let layout = 'auto';
          if (stage.id === 'prefilter') {
            const bindings = device.createBindGroupLayout({ entries: [
              { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 48 } },
              { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
              { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
              ...[3, 4, 5, 6].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE,
                storageTexture: { access: 'write-only', format: 'rgba16float' } })),
            ] });
            layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
          }
          const entryPoint = stage.id === 'gather' ? 'dofGatherMain' : `dof${stage.id[0].toUpperCase() + stage.id.slice(1)}Main`;
          compiledPasses[stage.id] = await device.createComputePipelineAsync({ label: `dof-${stage.id}`, layout, compute: { module, entryPoint } });
          stage.state = closed || deviceLost || !requested ? 'cancelled' : 'ready';
        } catch (error) { stage.state = 'failed'; throw error; }
        finally { stage.milliseconds = performance.now() - started; }
      }
      if (closed || deviceLost || !requested) return false;
      sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' });
      pipelines = compiledPasses; return true;
    })().catch(error => { failure = error; throw error; });
    const job = compilation;
    job.then(ready => { if (!ready && !closed && !failure && compilation === job) compilation = null; }, () => {});
    return compilation;
  }

  function createBundle(plan) {
    const bytes = plan.textureBytes + plan.uniformBytes;
    if (views.size >= maxViews || bytes > maxViewBytes || retainedBytes() + bytes > maxTotalBytes)
      throw RangeError('DOF resource budget exceeded');
    const bundle = { resources: [], bytes, size: plan.size, destroyed: false, external: null, groups: null };
    try {
      const texture = levels => {
        const resource = device.createTexture({ label: 'dof-view-layer', size: plan.size,
          mipLevelCount: levels, format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
        bundle.resources.push(resource); return resource;
      };
      bundle.layers = Array.from({ length: 4 }, () => texture(plan.mipSizes.length));
      bundle.blurred = Array.from({ length: 2 }, () => texture(1));
      bundle.uniforms = [48, 16].map(size => {
        const resource = device.createBuffer({ label: 'dof-view-frame', size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        bundle.resources.push(resource); return resource;
      });
      return bundle;
    } catch (error) { destroy(bundle); throw error; }
  }
  function bindGroups(bundle, textures, plan) {
    const identity = [textures.depth, textures.color, textures.target];
    if (bundle.external?.every((t, i) => t === identity[i])) return bundle.groups;
    const group = (pipeline, resources) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: resources.map((resource, binding) => ({ binding, resource })) });
    const single = (t, level = 0) => t.createView({ baseMipLevel: level, mipLevelCount: 1 });
    const layers = bundle.layers, blurred = bundle.blurred;
    const groups = {
      prefilter: group(pipelines.prefilter, [{ buffer: bundle.uniforms[0] }, textures.depth.createView(), textures.color.createView(),
        single(layers[0]), single(layers[1]), single(layers[3]), single(layers[2])]),
      reduce: plan.mipSizes.slice(1).map((_, i) => group(pipelines.reduce,
        [...layers.map(t => single(t, i)), ...layers.map(t => single(t, i + 1))])),
      gather: group(pipelines.gather, [{ buffer: bundle.uniforms[1] }, layers[0].createView(), layers[1].createView(), layers[3].createView(), sampler, ...blurred.map(t => t.createView())]),
      composite: group(pipelines.composite, [{ buffer: bundle.uniforms[0] }, textures.depth.createView(), textures.color.createView(),
        ...blurred.map(t => t.createView()), layers[2].createView(), sampler, textures.target.createView()]),
    };
    bundle.external = identity; bundle.groups = groups; return groups;
  }
  function beginFrame() { open(); if (frame) throw Error('DOF frame already open'); frame = { keys: new Set() }; }
  function encodeView({ enabled = false, key, encoder, depth, color, target, inputRect, mode, seed = 0,
    apertureDiameter, focusDistance, fovScale } = {}) {
    open(); if (!frame) throw Error('DOF frame not open');
    if (enabled !== true || !pipelines) return false;
    if (!((typeof key === 'string' && key.length) || (Number.isSafeInteger(key) && key >= 0))) throw TypeError('Invalid DOF view key');
    if (frame.keys.has(key)) throw Error('DOF view encoded twice before submission');
    if (!encoder?.beginComputePass || !depth || !color || !target || color === target) throw TypeError('DOF encoder/textures missing or aliased');
    if (depth.format !== 'rgba32float' || color.format !== 'rgba16float' || target.format !== 'rgba16float' ||
        !(depth.usage & GPUTextureUsage.TEXTURE_BINDING) || !(depth.usage & GPUTextureUsage.STORAGE_BINDING) ||
        !(color.usage & GPUTextureUsage.TEXTURE_BINDING) || !(target.usage & GPUTextureUsage.STORAGE_BINDING) ||
        depth.width !== color.width || depth.height !== color.height || target.width !== color.width || target.height !== color.height)
      throw TypeError('DOF external texture contract mismatch');
    const plan = planDofView({ sourceSize: [color.width, color.height], inputRect, mode, seed, apertureDiameter, focusDistance, fovScale });
    if (plan.size.some(v => v > (device.limits?.maxTextureDimension2D ?? 65535))) throw RangeError('DOF view exceeds device limits');
    let bundle = views.get(key);
    if (bundle && bundle.size.some((v, i) => v !== plan.size[i])) { retired.add(bundle); views.delete(key); bundle = null; }
    if (!bundle) { bundle = createBundle(plan); views.set(key, bundle); }
    frame.keys.add(key);
    const groups = bindGroups(bundle, { depth, color, target }, plan);
    device.queue.writeBuffer(bundle.uniforms[0], 0, plan.frameBytes);
    device.queue.writeBuffer(bundle.uniforms[1], 0, plan.gatherBytes);
    const dispatch = (id, group, size) => {
      const pass = encoder.beginComputePass({ label: `dof-${id}` });
      try { pass.setPipeline(pipelines[id]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(size[0] / 8), Math.ceil(size[1] / 8)); }
      finally { pass.end(); }
    };
    dispatch('prefilter', groups.prefilter, plan.size);
    groups.reduce.forEach((group, i) => dispatch('reduce', group, plan.mipSizes[i + 1]));
    dispatch('gather', groups.gather, plan.size); dispatch('composite', groups.composite, inputRect.slice(2));
    return true;
  }
  function finishFrame() {
    if (closed) throw Error('DOF owner disposed');
    if (!frame) throw Error('DOF frame not open');
    for (const [key, bundle] of views) if (!frame.keys.has(key)) { views.delete(key); retired.add(bundle); }
    frame = null; flushRetired();
  }
  function dispose() {
    if (disposal) return disposal;
    if (frame) throw Error('Submit or discard the DOF frame before disposal');
    closed = true;
    for (const bundle of views.values()) retired.add(bundle);
    views.clear(); flushRetired();
    disposal = (async () => {
      await Promise.allSettled([compilation, ...pending]);
      pipelines = sampler = null;
      for (const id of Object.keys(compiledPasses)) delete compiledPasses[id];
      if (retirementFailure) throw retirementFailure;
    })();
    return disposal;
  }
  return { prepare, beginFrame, encodeView, afterSubmit: finishFrame, discardFrame: finishFrame, dispose,
    getStatus: () => ({ ready: !!pipelines && !closed && !deviceLost, requested, closed, deviceLost, frameOpen: !!frame, views: views.size,
      retainedBytes: retainedBytes(), retirementJobs: pending.size,
      failure: failure || retirementFailure ? String((failure || retirementFailure).message ?? (failure || retirementFailure)) : null,
      stages: stages.map(s => ({ ...s })) }) };
}
