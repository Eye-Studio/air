import {
  STATIC_SUN_SHADOW_DEPTH_WGSL,
  STATIC_SUN_SHADOW_INSTANCE_DEPTH_WGSL,
  STATIC_SUN_SHADOW_INSTANCE_LAYOUT,
  STATIC_SUN_SHADOW_MAX_INSTANCES,
  STATIC_SUN_SHADOW_VERTEX_LAYOUT,
} from '../shaders/webgpu/static-sun-shadow.mjs';
import { createGpuBufferRetirement } from './gpu-buffer-retirement.mjs';

/** Owns only a fixed depth map and 64B matrix. Geometry remains caller-owned.
 * Submit the WHOLE encoder before afterSubmit; discard means never submit it.
 * Receivers must use enabled AND the returned mesh-local metre matrix.
 * Opt-in instanced draws reuse the same borrowed vertex/index buffers with a
 * compact local-metre offset buffer; the no-instance path stays byte-identical.
 * Optional instanceRuns issue contiguous drawIndexed(firstInstance) slices
 * against that same offset buffer without rewriting GPU memory. */
export async function createStaticSunShadowPass(device, { resolution = 2048, instanced = false } = {}) {
  if (!Number.isSafeInteger(resolution) || resolution < 1 || resolution > 4096
    || !Number.isSafeInteger(device?.limits?.maxTextureDimension2D)
    || resolution > device.limits.maxTextureDimension2D) {
    throw new RangeError('Static Sun shadow resolution exceeds fixed/device limit');
  }
  const module = device.createShaderModule({ label: 'static-sun-shadow', code: STATIC_SUN_SHADOW_DEPTH_WGSL });
  const errors = (await module.getCompilationInfo()).messages.filter(message => message.type === 'error');
  if (errors.length) throw new Error(errors.map(message => message.message).join('\n'));
  const pipeline = await device.createRenderPipelineAsync({
    label: 'static-sun-shadow', layout: 'auto',
    vertex: { module, entryPoint: 'staticSunShadowVertex', buffers: [STATIC_SUN_SHADOW_VERTEX_LAYOUT] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    // A PCF tap compares a neighbouring texel: cover its raster depth slope,
    // rather than hiding ground acne with a large world-distance receiver bias.
    depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less',
      depthBias: 2, depthBiasSlopeScale: 1 },
  });
  let instancePipeline = null;
  if (instanced) {
    const instanceModule = device.createShaderModule({
      label: 'static-sun-shadow-instances', code: STATIC_SUN_SHADOW_INSTANCE_DEPTH_WGSL,
    });
    const instanceErrors = (await instanceModule.getCompilationInfo()).messages.filter(message => message.type === 'error');
    if (instanceErrors.length) throw new Error(instanceErrors.map(message => message.message).join('\n'));
    instancePipeline = await device.createRenderPipelineAsync({
    label: 'static-sun-shadow-instances', layout: 'auto',
    vertex: {
      module: instanceModule, entryPoint: 'staticSunShadowVertex',
      buffers: [STATIC_SUN_SHADOW_VERTEX_LAYOUT, STATIC_SUN_SHADOW_INSTANCE_LAYOUT],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less',
      depthBias: 2, depthBiasSlopeScale: 1 },
    });
  }
  const retirement = createGpuBufferRetirement(device);
  let texture, uniform, view, group, instanceGroup;
  try {
    texture = device.createTexture({ label: 'static-sun-shadow-depth', size: [resolution, resolution],
      format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    view = texture.createView();
    uniform = device.createBuffer({ label: 'static-sun-shadow-frame', size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniform, size: 64 } }] });
    if (instancePipeline) instanceGroup = device.createBindGroup({ layout: instancePipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniform, size: 64 } }] });
  } catch (error) {
    uniform?.destroy(); texture?.destroy(); throw error;
  }
  retirement.own(texture); retirement.own(uniform);
  let pending = null, open = false, consumed = false, closed = false, failure = null;
  const live = () => {
    retirement.assertLive();
    if (closed || failure) throw new Error('Static Sun shadow closed or fence failed', { cause: failure });
  };
  const match = encoder => {
    if (!pending || pending !== encoder) throw new Error('Static Sun shadow pending encoder mismatch');
  };
  const buffer = (value, usage, stride, minimum, label) => {
    if (!value || typeof value.destroy !== 'function' || value.mapState !== 'unmapped'
      || !Number.isSafeInteger(value.size) || value.size < minimum || value.size % stride
      || !Number.isSafeInteger(value.usage) || (value.usage & usage) !== usage) {
      throw new TypeError(`Static Sun shadow invalid ${label} buffer`);
    }
  };
  return {
    beginFrame() {
      live();
      if (pending) throw new Error('Submit or discard static Sun shadow encoder before beginFrame');
      open = true; consumed = false;
    },
    encode(encoder, { geometry, frame } = {}) {
      live();
      if (!open || consumed || pending) throw new Error('Static Sun shadow requires one encode per beginFrame');
      if (!encoder || typeof encoder.beginRenderPass !== 'function') throw new TypeError('Render encoder required');
      if (typeof frame?.enabled !== 'boolean' || !(frame.matrix instanceof Float32Array)
        || frame.matrix.length !== 16 || !frame.matrix.every(Number.isFinite)) {
        throw new TypeError('Static Sun shadow requires boolean enabled and 16 finite f32 matrix words');
      }
      const draws = Array.isArray(geometry) ? geometry : [geometry];
      if (draws.length < 1 || draws.length > 16) throw new RangeError('Static Sun shadow requires 1..16 rigid draws');
      // Snapshot the complete draw list before issuing any GPU commands.
      const admitted = Array.from(draws, draw => {
        const count = draw?.indexCount;
        if (!Number.isSafeInteger(count) || count < 3 || count > 0xffffffff || count % 3) {
          throw new RangeError('Static Sun shadow requires uint32 triangle index count');
        }
        const vertexBuffer = draw.vertexBuffer, indexBuffer = draw.indexBuffer;
        buffer(vertexBuffer, GPUBufferUsage.VERTEX, 32, 96, 'packed32B vertex');
        buffer(indexBuffer, GPUBufferUsage.INDEX, 4, count * 4, 'uint32 index');
        if (vertexBuffer === indexBuffer) throw new TypeError('Distinct rigid vertex/index buffers required');
        const instanceCount = draw.instanceCount;
        const instanceBuffer = draw.instanceBuffer;
        const instanceRuns = draw.instanceRuns;
        if (instanceCount === undefined && instanceBuffer === undefined && instanceRuns === undefined) {
          return { vertexBuffer, indexBuffer, count, instanceCount: 0, instanceBuffer: null, instanceRuns: null };
        }
        if (!instancePipeline) throw new Error('Static Sun shadow instances are disabled');
        if (!Number.isSafeInteger(instanceCount) || instanceCount < 2
          || instanceCount > STATIC_SUN_SHADOW_MAX_INSTANCES) {
          throw new RangeError('Static Sun shadow instances require 2..16 compact local offsets');
        }
        buffer(instanceBuffer, GPUBufferUsage.VERTEX, 16, instanceCount * 16, 'instance offset');
        if (instanceBuffer === vertexBuffer || instanceBuffer === indexBuffer) {
          throw new TypeError('Distinct instance offset buffer required');
        }
        if (instanceRuns === undefined) {
          return { vertexBuffer, indexBuffer, count, instanceCount, instanceBuffer, instanceRuns: null };
        }
        if (!Array.isArray(instanceRuns) || instanceRuns.length > STATIC_SUN_SHADOW_MAX_INSTANCES) {
          throw new RangeError('Static Sun shadow instanceRuns admit 0..16 contiguous firstInstance slices');
        }
        const runs = instanceRuns.map(run => {
          const firstInstance = run?.firstInstance, runCount = run?.instanceCount;
          if (!Number.isSafeInteger(firstInstance) || firstInstance < 0
            || !Number.isSafeInteger(runCount) || runCount < 1
            || firstInstance + runCount > instanceCount) {
            throw new RangeError('Static Sun shadow instance run must stay inside the offset buffer');
          }
          return { firstInstance, instanceCount: runCount };
        });
        return { vertexBuffer, indexBuffer, count, instanceCount, instanceBuffer, instanceRuns: runs };
      });
      const matrix = new Float32Array(frame.matrix);
      const snapshot = Object.freeze({ enabled: frame.enabled, view, matrix: new Float32Array(matrix), resolution });
      // Even partial encoding reserves the uniform until the entire encoder is discarded.
      consumed = true; pending = encoder;
      if (!snapshot.enabled) return snapshot;
      device.queue.writeBuffer(uniform, 0, matrix);
      const pass = encoder.beginRenderPass({ label: 'static-sun-shadow', colorAttachments: [],
        depthStencilAttachment: { view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      try {
        for (const draw of admitted) {
          if (draw.instanceCount > 0) {
            if (draw.instanceRuns && draw.instanceRuns.length === 0) continue;
            pass.setPipeline(instancePipeline); pass.setBindGroup(0, instanceGroup);
            pass.setVertexBuffer(0, draw.vertexBuffer);
            pass.setVertexBuffer(1, draw.instanceBuffer);
            pass.setIndexBuffer(draw.indexBuffer, 'uint32');
            if (draw.instanceRuns) {
              for (const run of draw.instanceRuns) {
                pass.drawIndexed(draw.count, run.instanceCount, 0, 0, run.firstInstance);
              }
            } else {
              pass.drawIndexed(draw.count, draw.instanceCount);
            }
          } else {
            pass.setPipeline(pipeline); pass.setBindGroup(0, group);
            pass.setVertexBuffer(0, draw.vertexBuffer);
            pass.setIndexBuffer(draw.indexBuffer, 'uint32');
            pass.drawIndexed(draw.count);
          }
        }
      } finally { pass.end(); }
      return snapshot;
    },
    afterSubmit(encoder) {
      live(); match(encoder); pending = null; open = false;
      const completion = retirement.completion(Promise.resolve()).catch(error => { failure = error; throw error; });
      completion.catch(() => {});
      return completion;
    },
    discard(encoder) {
      if (!pending) return;
      match(encoder); pending = null; open = false;
    },
    dispose() {
      if (pending) return Promise.reject(new Error('Discard or submit static Sun shadow encoder before disposal'));
      closed = true; open = false;
      return retirement.dispose();
    },
  };
}
