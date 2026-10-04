/** Shared inspection pass adapter; WGSL contains the same optics in either host. */
export async function createGlassLiquidView(device, field, source, format) {
  if (!['rgba8unorm', 'bgra8unorm'].includes(format)) throw new RangeError('glass view expects encoded UNORM output');
  const usage = globalThis.GPUBufferUsage ?? { UNIFORM: 64, COPY_DST: 8 };
  device.pushErrorScope('validation');
  let scopeOpen = true;
  let uniform;
  try {
    const layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: 2, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 2, buffer: { type: 'read-only-storage' } },
    ] });
    const module = device.createShaderModule({ code: source, label: 'shared glass liquid view' });
    const pipeline = await device.createRenderPipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'vsMain' }, fragment: { module, entryPoint: 'fsMain', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
    uniform = device.createBuffer({ size: 80, usage: usage.UNIFORM | usage.COPY_DST, label: 'glass camera' });
    const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: { buffer: field } }] });
    scopeOpen = false;
    const error = await device.popErrorScope();
    if (error) throw new Error(`glass view pipeline: ${error.message}`);
    let dead = false, disposal = null;
    let uniformReleased = false;
    const releaseUniform = () => {
      if (uniformReleased) return;
      uniformReleased = true;
      uniform.destroy();
    };
    // A lost device retires all submitted references, even after a failed fence.
    if (device.lost) void device.lost.then(() => { dead = true; releaseUniform(); });
    return Object.freeze({
      draw(target, parameters) {
        if (dead) throw new Error('glass view disposed');
        if (!(parameters instanceof Float32Array) || parameters.length !== 20 || !parameters.every(Number.isFinite)) throw new TypeError('glass camera requires 80 finite bytes');
        device.queue.writeBuffer(uniform, 0, parameters);
        const encoder = device.createCommandEncoder({ label: 'glass liquid view' });
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end(); device.queue.submit([encoder.finish()]);
      },
      dispose() {
        dead = true;
        if (!disposal) disposal = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).then(releaseUniform).catch(error => { disposal = null; throw error; });
        return disposal;
      },
    });
  } catch (error) {
    if (scopeOpen) await device.popErrorScope().catch(() => {});
    uniform?.destroy();
    throw error;
  }
}
