import { prepareSpecularSkyDemand, createSpecularSkyDemandOwner } from './specular-sky-demand.mjs';
import { createSpecularSkyViewSources } from '../shaders/webgpu/specular-sky-view.mjs';

export async function prepareSpecularSkyView({ device, pipelineCache, ray, selector, producerBase, solarSource,
  sceneLayout, effectsLayout, transportLayout, demandRuntime, assertOpen = () => {} }) {
  const sources = createSpecularSkyViewSources({ producerBase, solarSource,
    selectModule: selector.selectStageModuleSource, functionRange: selector.functionRange });
  const compute = globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const outputLayout = { entries: [{ binding: 0, visibility: compute,
    storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } }] };
  const consumerLayout = { entries: [...transportLayout.entries,
    { binding: 2, visibility: compute, texture: { sampleType: 'float', viewDimension: '2d' } },
    { binding: 3, visibility: compute, sampler: { type: 'filtering' } },
    { binding: 4, visibility: compute, buffer: { type: 'uniform', minBindingSize: 32 } }] };
  async function compile(code, entryPoint, bindGroups) {
    assertOpen();
    let pipeline;
    if (pipelineCache) pipeline = await pipelineCache.getCompute(device, { code, entryPoint, bindGroups, assertOpen });
    else {
      const module = device.createShaderModule({ code, label: entryPoint });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(message => message.type === 'error');
      if (errors.length) throw Error(errors.map(message => message.message).join('\n'));
      const layout = device.createPipelineLayout({ bindGroupLayouts: bindGroups.map(d => device.createBindGroupLayout(d)) });
      pipeline = await device.createComputePipelineAsync({ layout, compute: { module, entryPoint } });
    }
    assertOpen(); return pipeline;
  }
  const producer = await compile(sources.producer, 'specularSkyViewMain', [sceneLayout, { entries: [] }, outputLayout]);
  const consumer = await compile(sources.consumer, 'specularMain', [sceneLayout, effectsLayout, consumerLayout]);
  if (!demandRuntime) {
    const hash = selector.functionRange(ray.createRayIntersectionsWGSL(), 'hash').text;
    demandRuntime = await prepareSpecularSkyDemand({ device, header: ray.createRayHeaderWGSL(32, true) + hash,
      selectModule: selector.selectStageModuleSource, assertOpen });
  }
  return Object.freeze({ producer, consumer, demand: demandRuntime });
}

/** One fresh angular texture per view; never a temporal cache. Call abort for
 * discarded encoders, afterSubmit only after queue submission, and close before
 * destroying borrowed scene uniforms/resources. */
export function createSpecularSkyViewOwner({ device, demandRuntime, maxViews = 3 }) {
  const demand = createSpecularSkyDemandOwner({ device, runtime: demandRuntime, maxViews });
  const views = new Map();
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear',
    addressModeU: 'repeat', addressModeV: 'clamp-to-edge' });
  let closed = false, currentEncoder = null, pending = false, closing = null;
  const open = () => { if (closed) throw Error('Specular sky owner closed'); };
  function beginFrame() {
    open(); demand.beginFrame(); currentEncoder = null; pending = false;
  }
  function encode({ encoder, runtime, sceneBindGroup, uniform, slot, hit0, hit1, hit2, width, height, minEligible }) {
    open();
    if (!runtime?.producer || !runtime.consumer || runtime.demand !== demandRuntime || !sceneBindGroup)
      throw TypeError('Specular sky runtime identity');
    if (currentEncoder && currentEncoder !== encoder) throw Error('Specular sky encoder identity');
    const lease = demand.encode({ encoder, slot, uniform, hit0, hit1, hit2, width, height, minEligible });
    currentEncoder = encoder; pending = true;
    let view = views.get(slot);
    if (!view) {
      const texture = device.createTexture({ label: 'specular-sky-view', size: [256, 128], format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
      try { view = { texture, view: texture.createView(), runtimes: new Map() }; views.set(slot, view); }
      catch (error) { texture.destroy(); throw error; }
    }
    let groups = view.runtimes.get(runtime);
    if (!groups) {
      groups = { producer: device.createBindGroup({ layout: runtime.producer.getBindGroupLayout(2),
        entries: [{ binding: 0, resource: view.view }] }),
        empty: device.createBindGroup({ layout: runtime.producer.getBindGroupLayout(1), entries: [] }),
        scratch: null, parameters: null, control: null, consumer: null };
      view.runtimes.set(runtime, groups);
    }
    const pass = encoder.beginComputePass({ label: 'specular-sky-view-produce' });
    try {
      pass.setPipeline(runtime.producer); pass.setBindGroup(0, sceneBindGroup);
      pass.setBindGroup(1, groups.empty); pass.setBindGroup(2, groups.producer);
      lease.dispatchLut(pass);
    } finally { pass.end(); }
    return Object.freeze({ pipeline: runtime.consumer,
      group2({ scratch, parameters }) {
        open();
        if (!pending || currentEncoder !== encoder || demand.getStatus().frame !== lease.generation)
          throw Error('Stale specular sky bindings');
        if (groups.scratch !== scratch || groups.parameters !== parameters || groups.control !== lease.control) {
          groups.consumer = device.createBindGroup({ layout: runtime.consumer.getBindGroupLayout(2), entries: [
            { binding: 0, resource: { buffer: scratch } }, { binding: 1, resource: { buffer: parameters, size: 16 } },
            { binding: 2, resource: view.view }, { binding: 3, resource: sampler },
            { binding: 4, resource: { buffer: lease.control, size: 32 } }] });
          groups.scratch = scratch; groups.parameters = parameters; groups.control = lease.control;
        }
        return groups.consumer;
      },
    });
  }
  function afterSubmit(encoder) {
    if (!pending) return;
    if (encoder !== currentEncoder) throw Error('Specular sky submission identity');
    demand.afterSubmit(encoder); pending = false;
  }
  function abort(encoder) {
    if (!pending) return;
    if (encoder !== currentEncoder) throw Error('Specular sky abort identity');
    demand.abort(encoder); pending = false;
  }
  function dispose() {
    if (closing) return closing;
    if (pending) return Promise.reject(Error('Specular sky must submit or abort before closing'));
    closed = true;
    closing = (async () => {
      await demand.dispose();
      for (const view of views.values()) view.texture.destroy();
      views.clear();
    })();
    closing.catch(() => { closing = null; }); return closing;
  }
  return Object.freeze({ beginFrame, encode, afterSubmit, abort, dispose,
    retire: () => demand.retire(), getStatus: () => ({ ...demand.getStatus(), textures: views.size }) });
}
