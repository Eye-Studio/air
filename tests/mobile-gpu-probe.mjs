const button = document.querySelector('#run');
const status = document.querySelector('#status');
const report = document.querySelector('#report');
const canvas = document.querySelector('#output');

button.addEventListener('click', async () => {
  button.disabled = true;
  let device;
  let context;
  const errors = [];
  const result = { schema: 'air-mobile-gpu-probe-v1', secureContext: isSecureContext,
    webgpu: !!navigator.gpu, userAgent: navigator.userAgent, gameAccepted: false };
  status.textContent = 'Checking';
  try {
    if (!isSecureContext || !navigator.gpu) throw new Error('Secure HTTPS and WebGPU are required. No WebGL fallback.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No WebGPU adapter');
    result.features = [...adapter.features];
    result.limits = { maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage,
      maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize };
    device = await adapter.requestDevice();
    device.addEventListener('uncapturederror', event => errors.push(event.error.message));
    device.pushErrorScope('validation');
    context = canvas.getContext('webgpu');
    if (!context) throw new Error('No WebGPU canvas');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const shader = device.createShaderModule({ code: `
      @vertex fn vs(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
        let p = array<vec2f,3>(vec2f(0.0,0.8),vec2f(-0.8,-0.8),vec2f(0.8,-0.8));
        return vec4f(p[i],0.0,1.0);
      }
      @fragment fn fs() -> @location(0) vec4f { return vec4f(0.9,0.55,0.2,1.0); }
    ` });
    const start = performance.now();
    const pipeline = await device.createRenderPipelineAsync({ layout: 'auto',
      vertex: { module: shader, entryPoint: 'vs' },
      fragment: { module: shader, entryPoint: 'fs', targets: [{ format }] } });
    result.pipelineMs = performance.now() - start;
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store',
      clearValue: { r: 0.035, g: 0.05, b: 0.065, a: 1 },
    }] });
    pass.setPipeline(pipeline);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    const validation = await device.popErrorScope();
    if (validation) errors.push(validation.message);
    if (errors.length) throw new Error(errors.join('; '));
    result.submitted = true;
    status.textContent = 'GPU submission passed. Verify the orange triangle visually. Game/device performance is not tested.';
    // Keep this single frame available for visual inspection; release on exit.
    addEventListener('pagehide', () => { context.unconfigure(); device.destroy(); }, { once: true });
  } catch (error) {
    result.error = String(error.message || error);
    status.textContent = 'GPU check failed';
    context?.unconfigure();
    device?.destroy();
    button.disabled = false;
  } finally {
    result.errors = errors;
    report.textContent = JSON.stringify(result, null, 2);
  }
});
