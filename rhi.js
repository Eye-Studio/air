(function () {
  const { BOOT_PLAN_WEBGPU } = window.EngineBootProgress || {};

  async function createRHI(canvas, options) {
    const runStep = options.onStage;
    if (typeof runStep !== 'function') {
      throw new Error('createRHI requires onStage boot step runner');
    }

    if (!navigator.gpu) {
      throw new Error('WebGPU is not available in this browser');
    }

    runStep.setPlan?.(BOOT_PLAN_WEBGPU || 24);
    const gpu = await createWebGPURHI(canvas, { ...options, onStage: runStep });
    console.info('RHI backend: WebGPU');
    return gpu;
  }

  window.createRHI = createRHI;

  const { createWebGPURHI } = window.EngineWebGPURHI;
})();
