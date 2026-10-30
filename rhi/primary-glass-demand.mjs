import { createPrimaryGlassDemandConfig, createPrimaryGlassDemandClassifierWGSL,
  createPrimaryGlassDemandFinalizerWGSL } from '../shaders/webgpu/primary-glass-demand.mjs';

export async function preparePrimaryGlassDemand({ device, source, functionRange, pipelineCache, dispatchDepths = [1, 3, 12], assertOpen = () => {} }) {
  const depths = createPrimaryGlassDemandConfig({ targetWidth: 1, targetHeight: 1, viewWidth: 1, viewHeight: 1, dispatchDepths }).dispatchDepths;
  const compute = globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const common = [{ binding: 0, visibility: compute, buffer: { type: 'uniform', minBindingSize: 48 } },
    { binding: 3, visibility: compute, buffer: { type: 'storage' } }];
  const classifierLayout = { entries: [...common,
    { binding: 1, visibility: compute, storageTexture: { access: 'read-only', format: 'rgba32float', viewDimension: '2d' } },
    { binding: 2, visibility: compute, storageTexture: { access: 'read-only', format: 'rgba16float', viewDimension: '2d' } }] };
  const finalizerLayout = { entries: [...common, { binding: 4, visibility: compute, buffer: { type: 'storage' } }] };
  async function compile(code, entryPoint, layout) {
    assertOpen();
    let result;
    if (pipelineCache) result = await pipelineCache.getCompute(device, { code, entryPoint, bindGroups: [layout], assertOpen });
    else {
      const module = device.createShaderModule({ code, label: entryPoint });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(message => message.type === 'error');
      if (errors.length) throw Error(errors.map(message => message.message).join('\n'));
      assertOpen();
      const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [device.createBindGroupLayout(layout)] });
      result = await device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } });
    }
    assertOpen(); return result;
  }
  const classifier = await compile(createPrimaryGlassDemandClassifierWGSL(source, functionRange), 'primaryGlassDemandMain', classifierLayout);
  const finalizer = await compile(createPrimaryGlassDemandFinalizerWGSL({ dispatchDepths: depths }), 'primaryGlassDemandFinalizeMain', finalizerLayout);
  return Object.freeze({ classifier, finalizer, dispatchDepths: depths });
}

/** Owns immutable per-view uniforms and same-frame indirect buffers. Does not
 * decide whether downstream color/distance ownership permits skipping Glass.
 * Caller must finish indirect use before beginFrame/resize/dispose. */
export function createPrimaryGlassDemandOwner({ device, runtime, targetWidth, targetHeight, waterEnabled }) {
  if (!runtime?.classifier || !runtime.finalizer) throw TypeError('Primary Glass demand runtime required');
  const depths = createPrimaryGlassDemandConfig({ targetWidth, targetHeight, viewWidth: targetWidth, viewHeight: targetHeight,
    waterEnabled, dispatchDepths: runtime.dispatchDepths ?? [1] }).dispatchDepths;
  const views = new Map(), retired = [];
  let frame = 0, frameEncoder = null, disposed = false;
  const usedSlots = new Set();
  const destroy = entry => { entry.uniform.destroy(); entry.demand.destroy(); entry.indirect.destroy(); };
  function open() { if (disposed) throw Error('Primary Glass demand owner disposed'); }
  function beginFrame() {
    open(); frame++; frameEncoder = null; usedSlots.clear();
    for (const entry of retired.splice(0)) destroy(entry);
  }
  function prepare({ encoder, plan, slot, hit0, hit2, viewOffsetX = 0, viewOffsetY = 0 }) {
    open();
    if (!Number.isSafeInteger(slot) || slot < 0 || !encoder || !hit0 || !hit2 || !plan?.tiles?.length)
      throw TypeError('Primary Glass demand view required');
    if (usedSlots.has(slot) || frameEncoder && frameEncoder !== encoder) throw Error('Primary Glass demand view reused before next frame');
    const tileSize = Math.max(plan.tiles[0].width, plan.tiles[0].height);
    const config = createPrimaryGlassDemandConfig({ targetWidth, targetHeight, viewWidth: plan.width, viewHeight: plan.height,
      viewOffsetX, viewOffsetY, tileSize, waterEnabled, dispatchDepths: depths });
    if (plan.tiles.length !== config.tileCount) throw Error('Primary Glass demand tile grid mismatch');
    for (const [i, tile] of plan.tiles.entries()) {
      const x = i % config.tilesX * tileSize, y = Math.floor(i / config.tilesX) * tileSize;
      const w = Math.min(tileSize, plan.width - x), h = Math.min(tileSize, plan.height - y);
      if (tile.x !== x || tile.y !== y || tile.width !== w || tile.height !== h
        || tile.workgroupsX !== Math.ceil(w / 8) || tile.workgroupsY !== Math.ceil(h / 8))
        throw Error('Primary Glass demand tile pairing mismatch');
    }
    const maxBuffer = device.limits?.maxBufferSize ?? 256 * 1024 * 1024;
    const maxStorage = device.limits?.maxStorageBufferBindingSize ?? 128 * 1024 * 1024;
    const maxGroups = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
    if ([config.demandBytes, config.indirectBytes].some(size => size > Math.min(maxBuffer, maxStorage))
      || [...config.classifierWorkgroups, ...config.finalizerWorkgroups, ...depths].some(n => n > maxGroups))
      throw Error('Primary Glass demand exceeds device limits');
    let entry = views.get(slot);
    if (!entry || entry.plan !== plan || entry.hit0 !== hit0 || entry.hit2 !== hit2
      || entry.offsetX !== viewOffsetX || entry.offsetY !== viewOffsetY) {
      const made = [];
      const buffer = descriptor => { const value = device.createBuffer(descriptor); made.push(value); return value; };
      let next;
      try {
        const uniform = buffer({ label: 'primary-glass-demand-view', size: 48, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
        new Uint32Array(uniform.getMappedRange()).set(config.uniforms); uniform.unmap();
        const demand = buffer({ label: 'primary-glass-demand-tiles', size: config.demandBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        const indirect = buffer({ label: 'primary-glass-demand-indirect', size: config.indirectBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT });
        const common = [{ binding: 0, resource: { buffer: uniform } }, { binding: 3, resource: { buffer: demand } }];
        const classifierGroup = device.createBindGroup({ layout: runtime.classifier.getBindGroupLayout(0), entries: [...common,
          { binding: 1, resource: hit0 }, { binding: 2, resource: hit2 }] });
        const finalizerGroup = device.createBindGroup({ layout: runtime.finalizer.getBindGroupLayout(0), entries: [...common,
          { binding: 4, resource: { buffer: indirect } }] });
        next = { plan, hit0, hit2, offsetX: viewOffsetX, offsetY: viewOffsetY, uniform, demand, indirect, classifierGroup, finalizerGroup };
      } catch (error) { for (const value of made) value.destroy(); throw error; }
      if (entry) retired.push(entry);
      views.set(slot, next); entry = next;
    }
    usedSlots.add(slot); frameEncoder = encoder;
    encoder.clearBuffer(entry.demand);
    for (const [name, pipeline, group, grid] of [
      ['classify', runtime.classifier, entry.classifierGroup, config.classifierWorkgroups],
      ['finalize', runtime.finalizer, entry.finalizerGroup, config.finalizerWorkgroups],
    ]) {
      const pass = encoder.beginComputePass({ label: 'primary-glass-demand-' + name });
      try { pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...grid); }
      finally { pass.end(); }
    }
    const epoch = frame; let finished = false;
    return Object.freeze({
      dispatch(pass, tileIndex, depth) {
        open();
        const bank = depths.indexOf(depth);
        if (finished || epoch !== frame || !Number.isSafeInteger(tileIndex) || tileIndex < 0 || tileIndex >= config.tileCount || bank < 0)
          throw Error('Stale or incompatible primary Glass indirect dispatch');
        pass.dispatchWorkgroupsIndirect(entry.indirect, (bank * config.tileCount + tileIndex) * 12);
      },
      finish() { finished = true; },
    });
  }
  function dispose() {
    if (disposed) return; disposed = true;
    for (const entry of views.values()) destroy(entry); for (const entry of retired) destroy(entry);
    views.clear(); retired.length = 0; usedSlots.clear();
  }
  return Object.freeze({ beginFrame, prepare, dispose });
}
