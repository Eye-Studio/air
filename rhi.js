(function () {
  const BACKEND_WEBGPU = 'webgpu';
  const BACKEND_WEBGL = 'webgl';
  const { BOOT_PLAN_WEBGPU, BOOT_PLAN_WEBGL } = window.EngineBootProgress || {};

  async function createRHI(canvas, options) {
    const mode = options.backendMode || 'auto';
    const runStep = options.onStage;
    if (typeof runStep !== 'function') {
      throw new Error('createRHI requires onStage boot step runner');
    }

    if (mode === BACKEND_WEBGL) {
      runStep.setPlan?.(BOOT_PLAN_WEBGL || 12);
      const webgl = await createWebGLRHI(canvas, { ...options, onStage: runStep });
      console.info('RHI backend: WebGL');
      return webgl;
    }

    if (navigator.gpu) {
      try {
        runStep.setPlan?.(BOOT_PLAN_WEBGPU || 38);
        const gpu = await createWebGPURHI(canvas, { ...options, onStage: runStep });
        console.info('RHI backend: WebGPU');
        return gpu;
      } catch (error) {
        if (mode === BACKEND_WEBGPU) {
          throw error;
        }
        console.warn('WebGPU init failed, falling back to WebGL:', error);
      }
    } else if (mode === BACKEND_WEBGPU) {
      throw new Error('WebGPU is not available in this browser');
    }

    runStep.setPlan?.(BOOT_PLAN_WEBGL || 12);
    const webgl = await createWebGLRHI(canvas, { ...options, onStage: runStep });
    console.info('RHI backend: WebGL');
    return webgl;
  }

  window.createRHI = createRHI;

  const { createWebGLRHI } = window.EngineWebGLRHI;
  const { createWebGPURHI } = window.EngineWebGPURHI;


})();
