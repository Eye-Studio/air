const button = document.querySelector('#run');
const result = document.querySelector('#result');

button.addEventListener('click', async () => {
  button.disabled = true;
  result.textContent = 'Running';
  let device;
  try {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) throw Error('Loopback only');
    const response = await fetch('./glass-reconstructed-fixture.json');
    if (!response.ok) throw Error(`Missing QA fixture (${response.status})`);
    const { shaders, strides, dispatchZ, frames, width, height } = await response.json();
    if (strides.join() !== '3024,912' || frames.length !== 2 || width !== 259 || height !== 9
        || shaders.length !== 2 || shaders.some(stages => stages.length !== 5)) {
      throw Error('Expected reconstructed dry Glass fixture');
    }
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw Error('WebGPU adapter unavailable');
    device = await adapter.requestDevice();
    const errors = [];
    device.addEventListener('uncapturederror', event => errors.push(event.error.message));
    device.pushErrorScope('validation');
    const storage = size => device.createBuffer({ size, usage: GPUBufferUsage.STORAGE
      | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const primary = storage(frames[0].primary.length * 4);
    const secondary = storage(frames[0].secondary.length * 4);
    const output = storage(width * height * 16);
    const target = device.createTexture({ size: [width, height], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
    const tile = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const readback = device.createBuffer({ size: output.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const layout = device.createBindGroupLayout({ entries: Array.from({ length: 6 }, (_, binding) => ({
      binding, visibility: GPUShaderStage.COMPUTE,
      ...(binding === 1 ? { texture: {} } : { buffer: {
        type: binding === 4 ? 'uniform' : [2, 5].includes(binding) ? 'read-only-storage' : 'storage',
      } }),
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const variants = [];
    const poison = buffer => device.queue.writeBuffer(buffer, 0, new Uint32Array(buffer.size / 4).fill(0x7fc01234));
    for (const [arm, stride] of strides.entries()) {
      const edge = arm === 0 ? width : 128;
      const scratch = storage(stride * edge * height);
      poison(scratch);
      const group = device.createBindGroup({ layout, entries: [scratch, target, primary, output, tile, secondary]
        .map((resource, binding) => ({ binding, resource: binding === 1 ? resource : { buffer: resource } })) });
      const pipelines = [];
      for (const code of shaders[arm]) {
        const module = device.createShaderModule({ code });
        pipelines.push(await device.createComputePipelineAsync({ layout: pipelineLayout,
          compute: { module, entryPoint: 'glassMain' } }));
      }
      variants.push({ edge, group, pipelines });
    }
    let channels = 0;
    for (const frame of frames) {
      device.queue.writeBuffer(primary, 0, Uint32Array.from(frame.primary));
      device.queue.writeBuffer(secondary, 0, Uint32Array.from(frame.secondary));
      let reference;
      for (const [arm, { edge, group, pipelines }] of variants.entries()) {
        poison(output);
        for (let x = 0; x < width; x += edge) {
          const w = Math.min(edge, width - x);
          device.queue.writeBuffer(tile, 0, new Uint32Array([x, 0, w, height]));
          const encoder = device.createCommandEncoder();
          for (const [stage, pipeline] of pipelines.entries()) {
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(height / 8), dispatchZ[arm][stage]);
            pass.end();
          }
          if (x + w === width) encoder.copyBufferToBuffer(output, 0, readback, 0, output.size);
          device.queue.submit([encoder.finish()]);
        }
        await readback.mapAsync(GPUMapMode.READ);
        const values = new Uint32Array(readback.getMappedRange().slice(0));
        readback.unmap();
        if (!new Float32Array(values.buffer).every(Number.isFinite)) throw Error('Non-finite output');
        if (arm === 0) reference = values;
        else {
          if (!values.every((value, i) => value === reference[i])) throw Error('Exact output comparison failed');
          channels += values.length;
        }
      }
    }
    const validation = await device.popErrorScope();
    if (validation || errors.length) throw Error(validation?.message ?? errors.join('\n'));
    result.textContent = `PASS ${channels} exact channels; ${adapter.info.description || adapter.info.device || adapter.info.vendor}`;
  } catch (error) {
    result.textContent = `FAIL: ${error.message}`;
  } finally {
    device?.destroy();
    button.disabled = false;
  }
});
