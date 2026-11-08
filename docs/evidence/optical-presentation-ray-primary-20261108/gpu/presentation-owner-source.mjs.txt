import { createOpticalPresentationWGSL } from '../shaders/webgpu/optical-presentation.mjs';

/** Borrowed, mono view-local output adapter; owns no frame textures/buffers.
 * Consume inside the graph's command encoder, before its submission ticket.
 * Caller must disable extra post DOF/temporal and late raster composition. */
export function createWebGPUOpticalPresentation({ device, h, params, sceneLayout,
  admitCompile = work => work(), saveSource } = {}) {
  if (!device?.createComputePipelineAsync || !sceneLayout || typeof admitCompile !== 'function')
    throw TypeError('Optical presentation device/layout/compiler required');
  let pipeline, ioLayout, motionLayout, preparation, closed = false, requested = false, failure;
  const live = () => { if (closed || failure) throw Error('Optical presentation unavailable'); };
  device.lost?.then(() => { closed = true; pipeline = null; }).catch(error => { failure ||= error; });
  function prepare({ enabled = false } = {}) {
    live(); if (typeof enabled !== 'boolean') throw TypeError('Explicit optical presentation demand required');
    requested = enabled;
    if (!enabled) return Promise.resolve(false);
    if (pipeline) return Promise.resolve(true);
    if (preparation) return preparation;
    preparation = Promise.resolve().then(() => admitCompile(async () => {
      if (closed || !requested) return false;
      const code = createOpticalPresentationWGSL({ h, params });
      await saveSource?.('presentation', code);
      if (closed || !requested) return false;
      const module = device.createShaderModule({ code, label: 'optical-presentation' });
      const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
      if (errors.length) throw Error(errors.map(m => m.message).join('\n'));
      if (closed || !requested) return false;
      ioLayout = device.createBindGroupLayout({ entries: [0, 1, 2, 3, 5, 6, 7].map(binding => ({
        binding, visibility: GPUShaderStage.COMPUTE, storageTexture: {
          format: binding === 0 ? 'rgba32float' : 'rgba16float', access: binding >= 6 ? 'write-only' : 'read-only',
        },
      })) });
      motionLayout = device.createBindGroupLayout({ entries: [{ binding: 0,
        visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } }] });
      const candidate = await device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, ioLayout, motionLayout] }),
        compute: { module, entryPoint: 'outputMain' },
      });
      if (closed || !requested) return false;
      pipeline = candidate; return true;
    })).catch(error => { failure ||= error; throw error; }).finally(() => { preparation = null; });
    preparation.catch(() => {}); return preparation;
  }
  function encode({ encoder, sceneGroup, primary, radiance, motion, scene, focus,
    primaryOwner, lateRaster, eyeOffsetX, postDof, postTemporal } = {}) {
    live();
    if (!requested || !pipeline) throw Error('Optical presentation is not ready');
    if (primaryOwner !== 'ray-aperture' || lateRaster !== false || eyeOffsetX !== 0
        || postDof !== false || postTemporal !== false) throw Error('Exclusive mono optical output ownership required');
    if (!encoder?.beginComputePass || !sceneGroup || !Array.isArray(primary) || primary.length !== 4)
      throw TypeError('Complete optical presentation inputs required');
    const textures = [...primary, radiance, motion, scene, focus];
    if (new Set(textures).size !== textures.length) throw TypeError('Optical presentation texture alias');
    const width = primary[0]?.width, height = primary[0]?.height;
    if (![width, height].every(v => Number.isInteger(v) && v > 0)) throw RangeError('Optical presentation extent');
    for (const [i, texture] of textures.entries()) {
      const usage = i >= 6 || i < 5 ? GPUTextureUsage.STORAGE_BINDING : GPUTextureUsage.TEXTURE_BINDING;
      if (!texture?.createView || texture.width !== width || texture.height !== height
          || texture.format !== (i === 0 ? 'rgba32float' : 'rgba16float')
          || (texture.dimension ?? '2d') !== '2d' || (texture.depthOrArrayLayers ?? 1) !== 1
          || (texture.sampleCount ?? 1) !== 1 || !(texture.usage & usage))
        throw TypeError('Optical presentation texture contract');
    }
    const io = device.createBindGroup({ layout: ioLayout, entries: [0, 1, 2, 3, 5, 6, 7].map((binding, i) => ({
      binding, resource: [...primary, radiance, scene, focus][i].createView(),
    })) });
    const vectors = device.createBindGroup({ layout: motionLayout,
      entries: [{ binding: 0, resource: motion.createView() }] });
    const pass = encoder.beginComputePass();
    try {
      pass.setPipeline(pipeline);
      [sceneGroup, io, vectors].forEach((group, i) => pass.setBindGroup(i, group));
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
    } finally { pass.end(); }
  }
  return { prepare, encode, dispose() { closed = true; requested = false; pipeline = null; },
    getStatus: () => ({ requested, closed, ready: !!pipeline && !closed && !failure,
      failure: failure ? String(failure.message ?? failure) : null, ownedBytes: 0 }) };
}
