import { RIGID_SURFACE_WGSL } from '../shaders/webgpu/rigid-surface.mjs';

export function packRigidVertices(mesh) {
  const count = mesh?.positions?.length / 3;
  if (!Number.isSafeInteger(count) || count < 3 || mesh.normals?.length !== count * 3
    || mesh.uvs?.length !== count * 2 || !mesh.indices?.length || mesh.indices.length % 3) {
    throw new RangeError('Incomplete rigid surface');
  }
  if ((mesh.materials?.length ?? 1) !== 1 || mesh.groups?.some(group=>group.materialIndex!==0)) {
    throw new RangeError('Rigid draw requires one material; split material groups before upload');
  }
  const vertices = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    vertices.set(mesh.positions.slice(i*3,i*3+3), i*8);
    vertices.set(mesh.normals.slice(i*3,i*3+3), i*8+3);
    vertices.set(mesh.uvs.slice(i*2,i*2+2), i*8+6);
    if (!(Math.hypot(...vertices.slice(i*8+3,i*8+6))>0)) throw new RangeError('Zero rigid normal');
  }
  if (!vertices.every(Number.isFinite)) throw new RangeError('Nonfinite rigid vertex');
  for (const index of mesh.indices) if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError('Invalid rigid index');
  }
  return { vertices, indices: Uint32Array.from(mesh.indices) };
}

/** Encoder/attachments/texture are caller-owned. Dispose only after their GPU fence. */
export async function createRigidSurfacePass(device, { format = 'rgba16float', depthFormat = 'depth32float' } = {}) {
  const module = device.createShaderModule({ label: 'rigid-surface', code: RIGID_SURFACE_WGSL });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter(message => message.type === 'error');
  if (errors.length) throw new Error(errors.map(e => `${e.lineNum}:${e.linePos} ${e.message}`).join('\n'));
  const pipeline = await device.createRenderPipelineAsync({
    label: 'rigid-surface', layout: 'auto',
    vertex: { module, entryPoint: 'vsMain', buffers: [{ arrayStride: 32, attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x3' },
      { shaderLocation: 2, offset: 24, format: 'float32x2' },
    ] }] },
    fragment: { module, entryPoint: 'fsMain', targets: [{ format }] },
    primitive: { topology: 'triangle-list', cullMode: 'back', frontFace: 'ccw' },
    depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
  });
  const resources = new Map(); let disposed = false;
  function alive() { if (disposed) throw new Error('Rigid pass disposed'); }
  return {
    upload(mesh, textureView, sampler) {
      alive(); const packed = packRigidVertices(mesh); const buffers = [];
      try {
        for (const data of [packed.vertices, packed.indices]) {
          const buffer = device.createBuffer({ label:'rigid-mesh', size:data.byteLength,
            usage:GPUBufferUsage.COPY_DST | (data === packed.vertices ? GPUBufferUsage.VERTEX : GPUBufferUsage.INDEX) });
          buffers.push(buffer); device.queue.writeBuffer(buffer, 0, data);
        }
        const uniforms = device.createBuffer({ label:'rigid-frame', size:256,
          usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); buffers.push(uniforms);
        const group = device.createBindGroup({ layout:pipeline.getBindGroupLayout(0), entries:[
          { binding:0, resource:{ buffer:uniforms } }, { binding:1, resource:sampler },
          { binding:2, resource:textureView },
        ] });
        const handle = Object.freeze({ kind:'rigid-surface' });
        resources.set(handle,{ buffers, uniforms, group, count:packed.indices.length, encoders:new WeakSet() });
        return handle;
      } catch (error) { buffers.forEach(b => b.destroy()); throw error; }
    },
    encode(encoder, handle, { colorView, depthView, frame, clearColor = null }) {
      alive(); const resource = resources.get(handle);
      if (!resource) throw new Error('Foreign or released rigid mesh');
      if (!(frame instanceof Float32Array) || frame.length !== 64 || !frame.every(Number.isFinite)) {
        throw new RangeError('Rigid frame requires64 finite f32 words');
      }
      // queue writes are not snapshots: a second view must have its own handle.
      if (resource.encoders.has(encoder)) throw new Error('Rigid mesh requires distinct per-view uniforms');
      resource.encoders.add(encoder);
      device.queue.writeBuffer(resource.uniforms, 0, frame);
      const pass = encoder.beginRenderPass({ colorAttachments:[{ view:colorView,
        loadOp:clearColor ? 'clear' : 'load', storeOp:'store', ...(clearColor ? { clearValue:clearColor } : {}) }],
        depthStencilAttachment:{ view:depthView, depthLoadOp:clearColor ? 'clear' : 'load',
          depthStoreOp:'store', depthClearValue:1 } });
      pass.setPipeline(pipeline); pass.setBindGroup(0,resource.group);
      pass.setVertexBuffer(0,resource.buffers[0]); pass.setIndexBuffer(resource.buffers[1],'uint32');
      pass.drawIndexed(resource.count); pass.end();
    },
    release(handle) {
      alive(); const resource = resources.get(handle);
      if (!resource) throw new Error('Foreign or released rigid mesh');
      resources.delete(handle); resource.buffers.forEach(b => b.destroy());
    },
    dispose() {
      if (disposed) return; disposed = true;
      for (const resource of resources.values()) resource.buffers.forEach(b => b.destroy()); resources.clear();
    },
  };
}
