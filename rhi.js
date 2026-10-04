(function () {
  const { BOOT_PLAN_WEBGPU } = window.EngineBootProgress || {};

  async function createRHI(canvas, options) {
    const runStep = options.onStage;
    if (typeof runStep !== 'function') {
      throw new Error('createRHI requires onStage boot step runner');
    }

    if (!globalThis.isSecureContext) {
      throw new Error('WebGPU requires a secure connection. Open this site over trusted HTTPS (not http://192.168.x.x), or use localhost on this device.');
    }
    if (!navigator.gpu || !globalThis.GPUShaderStage) {
      throw new Error('WebGPU is unavailable in this browser. Use a browser with WebGPU support and enabled GPU acceleration. This engine has no WebGL fallback.');
    }

    runStep.setPlan?.(BOOT_PLAN_WEBGPU || 24);
    const gpu = await createWebGPURHI(canvas, { ...options, onStage: runStep });
    console.info('RHI backend: WebGPU');
    return gpu;
  }

  window.createRHI = createRHI;

  const { createWebGPURHI } = window.EngineWebGPURHI;
})();
