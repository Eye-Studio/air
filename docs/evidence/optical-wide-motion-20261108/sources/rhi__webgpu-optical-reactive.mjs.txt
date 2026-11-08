import { createOpticalReactiveSupport } from '../shaders/webgpu/optical-reactive-support.mjs';
import { createOpticalReactiveStepSupport } from '../shaders/webgpu/optical-reactive-steps.mjs';
import { planOpticalDilation } from '../engine/render/optical-dilation-plan.mjs';

/** Stateless graph preparation: caller owns admission, cancellation and failure
 * latching. A cancelled bank is never returned for publication. No GPU payload
 * buffers/textures are allocated here. */
export async function prepareOpticalReactivePipelines({ device, h, admitCompile = work => work(),
  shouldContinue = () => true, saveSource, dilation = 'linear' } = {}) {
  if (!['linear', 'steps'].includes(dilation)) throw TypeError('Explicit reactive dilation policy required');
  if (!device?.createComputePipelineAsync || typeof admitCompile !== 'function' || typeof shouldContinue !== 'function') throw TypeError('Reactive compiler/device required');
  const graph = dilation === 'steps' ? createOpticalReactiveStepSupport({ h }) : createOpticalReactiveSupport({ h }), bank = dilation === 'steps' ? { dilation } : {};
  for (const id of Object.keys(graph.entries)) {
    if (!shouldContinue()) return null;
    await admitCompile(async () => {
      if (!shouldContinue()) return;
      if (saveSource) await saveSource(id, graph[id]);
      const module = device.createShaderModule({ code: graph[id], label: `optical-reactive-${id}` });
      const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
      if (errors.length) throw Error(errors.map(m => m.message).join('\n'));
      if (!shouldContinue()) return;
      const entries = [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 32 } }];
      if (id === 'seed') {
        for (let i = 1; i <= 6; i++) entries.push({ binding: i, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } });
        entries.push({ binding: 7, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba8unorm', access: 'write-only' } });
      } else {
        entries.push({ binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba8unorm', access: 'write-only' } });
        if (id === 'vertical' || id === 'finish') entries.push({ binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } });
      }
      const layout = device.createBindGroupLayout({ entries });
      const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: graph.entries[id] } });
      if (shouldContinue()) bank[id] = { pipeline, layout };
    });
    if (!shouldContinue() || !bank[id]) return null;
  }
  return Object.freeze(bank);
}

/** Encode borrowed immutable packets and per-view masks. Allocations, uploads,
 * frame fences and transport/geometry correspondence belong to the caller. */
export function encodeOpticalReactiveSupport({ device, encoder, bank, plan, inputs, masks, frameBuffer, tileBuffer, stepBuffers } = {}) {
  const stepped = bank?.dilation === 'steps', ids = stepped ? ['seed', 'step', 'finish'] : ['seed', 'horizontal', 'vertical'];
  if (!device?.createBindGroup || !encoder?.beginComputePass || bank?.dilation !== undefined && !['linear', 'steps'].includes(bank.dilation)
    || !ids.every(id => bank?.[id]?.pipeline && bank[id].layout)) throw TypeError('Ready reactive graph required');
  const frame = plan?.frameBytes;
  if (!(frame instanceof Uint8Array) || frame.byteLength !== 32 || frame.byteOffset % 4) throw TypeError('Reactive 32B frame packet required');
  const words = new Uint32Array(frame.buffer, frame.byteOffset, 8), [ox, oy, width, height, rx, ry, flags, tileWords] = words;
  if (ox || oy || !width || !height || width > 16384 || height > 16384 || width * height > 4 * 1024 ** 2 || rx > (stepped ? width - 1 : 384) || ry > (stepped ? height - 1 : 384) || flags > 31 || tileWords !== Math.ceil(width / 8) * Math.ceil(height / 8)) throw RangeError('Reactive view/support bounds');
  const external = ['guide', 'material', 'motion', 'normal', 'previousGuide', 'previousNormal'].map(key => inputs?.[key]);
  const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba32float', 'rgba16float'];
  const valid = (t, format, usage) => t?.createView && t.width === width && t.height === height && t.format === format
    && (t.depthOrArrayLayers ?? 1) === 1 && (t.sampleCount ?? 1) === 1 && (t.dimension ?? '2d') === '2d' && (t.usage & usage) === usage;
  if (!Array.isArray(masks) || masks.length !== 3 || ![0, 1, 2].every(i => Object.hasOwn(masks, i))
    || new Set([...external, ...masks]).size !== 9 || external.some((t, i) => !valid(t, formats[i], GPUTextureUsage.TEXTURE_BINDING))
    || masks.some(t => !valid(t, 'rgba8unorm', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING))) throw TypeError('Distinct view-local reactive inputs/masks required');
  if (frameBuffer === tileBuffer || !frameBuffer || frameBuffer.size < 32 || !(frameBuffer.usage & GPUBufferUsage.UNIFORM)
    || !tileBuffer || tileBuffer.size < Math.max(4, tileWords * 4) || !(tileBuffer.usage & GPUBufferUsage.STORAGE)) throw TypeError('Borrowed immutable reactive packets required');
  const steps = stepped && !(flags & 1) ? planOpticalDilation({ width, height, radiusX: rx, radiusY: ry }) : [];
  if (stepped && (!Array.isArray(stepBuffers) || stepBuffers.length < steps.length || stepBuffers.length > Math.ceil(Math.log2(width)) + Math.ceil(Math.log2(height))
    || !Array.from({ length: stepBuffers.length }, (_, i) => Object.hasOwn(stepBuffers, i)).every(Boolean)
    || new Set([frameBuffer, tileBuffer, ...stepBuffers]).size !== stepBuffers.length + 2
    || stepBuffers.some(b => !b || b.size < 32 || !(b.usage & GPUBufferUsage.UNIFORM)))) throw TypeError('Distinct immutable reactive step packets required');
  const dispatch = (id, resources, groups, packet = frameBuffer) => {
    const group = device.createBindGroup({ layout: bank[id].layout, entries: [{ binding: 0, resource: { buffer: packet, size: 32 } }, ...resources] });
    const p = encoder.beginComputePass();
    try { p.setPipeline(bank[id].pipeline); p.setBindGroup(0, group); p.dispatchWorkgroups(...groups); } finally { p.end(); }
  };
  dispatch('seed', [...external.map((t, i) => ({ binding: i + 1, resource: t.createView() })), { binding: 7, resource: masks[0].createView() }], [Math.ceil(width / 8), Math.ceil(height / 8)]);
  if (flags & 1) return masks[0];
  if (stepped) {
    let current = masks[0];
    for (const [i] of steps.entries()) {
      const target = masks[1 + i % 2];
      dispatch('step', [{ binding: 1, resource: current.createView() }, { binding: 2, resource: target.createView() }], [Math.ceil(width / 8), Math.ceil(height / 8)], stepBuffers[i]);
      current = target;
    }
    const target = current === masks[1] ? masks[2] : masks[1];
    dispatch('finish', [{ binding: 1, resource: current.createView() }, { binding: 2, resource: target.createView() }, { binding: 3, resource: { buffer: tileBuffer, size: tileWords * 4 } }], [Math.ceil(width / 8), Math.ceil(height / 8)]);
    return target;
  }
  dispatch('horizontal', [{ binding: 1, resource: masks[0].createView() }, { binding: 2, resource: masks[1].createView() }], [Math.ceil(width / 128), height]);
  dispatch('vertical', [{ binding: 1, resource: masks[1].createView() }, { binding: 2, resource: masks[2].createView() }, { binding: 3, resource: { buffer: tileBuffer, size: tileWords * 4 } }], [width, Math.ceil(height / 128)]);
  return masks[2];
}
