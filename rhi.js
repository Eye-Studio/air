(function () {
  const BACKEND_WEBGPU = 'webgpu';
  const BACKEND_WEBGL = 'webgl';

  async function createRHI(canvas, options) {
    const mode = options.backendMode || 'auto';
    const onStage = options.onStage;

    if (mode === BACKEND_WEBGL) {
      await onStage?.('Initializing WebGL…');
      const webgl = await createWebGLRHI(canvas, options);
      console.info('RHI backend: WebGL');
      return webgl;
    }

    if (navigator.gpu) {
      try {
        const gpu = await createWebGPURHI(canvas, options);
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

    await onStage?.('Falling back to WebGL…');
    const webgl = await createWebGLRHI(canvas, options);
    console.info('RHI backend: WebGL');
    return webgl;
  }

  window.createRHI = createRHI;

  const { createWebGLRHI } = window.EngineWebGLRHI;
  const { createWebGPURHI } = window.EngineWebGPURHI;


})();
