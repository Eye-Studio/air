(function () {
  function createWebGPUFrameTargets(options) {
    const {
      device,
      context,
      canvas,
      sceneFormat,
      postBindGroupLayout,
      blitBindGroupLayout,
      blitSampler,
      postUniformBuffer,
    } = options;
    let targetWidth = 0;
    let targetHeight = 0;
    let sceneTexture = null;
    let focusTexture = null;
    let postTexture = null;
    let prevPostTexture = null;
    let accumTexture = null;
    let sceneCopyTexture = null;
    let viewPassIndex = 0;

    const state = {
      canvasTextureView: null,
      sceneTextureView: null,
      sceneCopyTextureView: null,
      focusTextureView: null,
      postTextureView: null,
      prevPostTextureView: null,
      accumTextureView: null,
      postBindGroup: null,
      blitBindGroup: null,
      firstPass: true,
      get targetWidth() { return targetWidth; },
      get targetHeight() { return targetHeight; },
    };

    function destroyFrameTextures() {
      if (sceneTexture) sceneTexture.destroy();
      if (focusTexture) focusTexture.destroy();
      if (postTexture) postTexture.destroy();
      if (prevPostTexture) prevPostTexture.destroy();
      if (accumTexture) accumTexture.destroy();
      if (sceneCopyTexture) sceneCopyTexture.destroy();
    }

    function ensurePostTextures(width, height) {
      if (width === targetWidth && height === targetHeight && sceneTexture && postTexture) return;
      targetWidth = width;
      targetHeight = height;
      destroyFrameTextures();
      sceneTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
      });
      focusTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      postTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      });
      prevPostTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      });
      accumTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      });
      sceneCopyTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      state.sceneTextureView = sceneTexture.createView();
      state.sceneCopyTextureView = sceneCopyTexture.createView();
      state.focusTextureView = focusTexture.createView();
      state.postTextureView = postTexture.createView();
      state.prevPostTextureView = prevPostTexture.createView();
      state.accumTextureView = accumTexture.createView();
      state.postBindGroup = device.createBindGroup({
        layout: postBindGroupLayout,
        entries: [
          { binding: 0, resource: state.sceneTextureView },
          { binding: 1, resource: state.postTextureView },
          { binding: 2, resource: { buffer: postUniformBuffer } },
          { binding: 3, resource: state.prevPostTextureView },
          { binding: 4, resource: state.accumTextureView },
          { binding: 5, resource: state.focusTextureView },
        ],
      });
      state.blitBindGroup = device.createBindGroup({
        layout: blitBindGroupLayout,
        entries: [
          { binding: 0, resource: blitSampler },
          { binding: 1, resource: state.postTextureView },
        ],
      });
    }

    return {
      state,
      ensurePostTextures,
      beginFrame(frame) {
        ensurePostTextures(frame.renderWidth || canvas.width, frame.renderHeight || canvas.height);
        state.canvasTextureView = context.getCurrentTexture().createView();
        state.firstPass = true;
        viewPassIndex = 0;
      },
      nextViewSlot(uniformBufferCount) {
        const slot = viewPassIndex % uniformBufferCount;
        viewPassIndex++;
        return slot;
      },
      markViewDrawn() {
        state.firstPass = false;
      },
      copySceneForCharacter(encoder) {
        encoder.copyTextureToTexture(
          { texture: sceneTexture },
          { texture: sceneCopyTexture },
          [targetWidth, targetHeight],
        );
      },
      copyPostToHistory(encoder) {
        encoder.copyTextureToTexture({ texture: postTexture }, { texture: prevPostTexture }, [targetWidth, targetHeight]);
        encoder.copyTextureToTexture({ texture: postTexture }, { texture: accumTexture }, [targetWidth, targetHeight]);
      },
      dispose: destroyFrameTextures,
    };
  }

  window.EngineWebGPUFrameTargets = { createWebGPUFrameTargets };
})();
