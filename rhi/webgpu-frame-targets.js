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
    let gbufHit0 = null;
    let gbufHit1 = null;
    let gbufHit2 = null;
    let gbufHit3 = null;
    let litColorTexture = null;
    let fxColorTexture = null;
    let fxScratchTexture = null;
    let fxTempTexture = null;
    let viewPassIndex = 0;

    const state = {
      canvasTextureView: null,
      sceneTextureView: null,
      sceneCopyTextureView: null,
      gbufHit0View: null,
      gbufHit1View: null,
      gbufHit2View: null,
      gbufHit3View: null,
      litColorView: null,
      fxColorView: null,
      fxScratchView: null,
      fxTempView: null,
      sceneStorageView: null,
      focusStorageView: null,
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
      if (gbufHit0) gbufHit0.destroy();
      if (gbufHit1) gbufHit1.destroy();
      if (gbufHit2) gbufHit2.destroy();
      if (gbufHit3) gbufHit3.destroy();
      if (litColorTexture) litColorTexture.destroy();
      if (fxColorTexture) fxColorTexture.destroy();
      if (fxScratchTexture) fxScratchTexture.destroy();
      if (fxTempTexture) fxTempTexture.destroy();
    }

    function createProStorageTexture(width, height, format) {
      return device.createTexture({
        size: [width, height],
        format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
    }

    function ensurePostTextures(width, height) {
      if (width === targetWidth && height === targetHeight && sceneTexture && postTexture) return;
      targetWidth = width;
      targetHeight = height;
      destroyFrameTextures();
      sceneTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT
          | GPUTextureUsage.TEXTURE_BINDING
          | GPUTextureUsage.COPY_SRC
          | GPUTextureUsage.STORAGE_BINDING,
      });
      focusTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT
          | GPUTextureUsage.TEXTURE_BINDING
          | GPUTextureUsage.STORAGE_BINDING,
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
      gbufHit0 = createProStorageTexture(width, height, 'rgba16float');
      gbufHit1 = createProStorageTexture(width, height, 'rgba16float');
      gbufHit2 = createProStorageTexture(width, height, 'rgba16float');
      gbufHit3 = createProStorageTexture(width, height, 'rgba16float');
      litColorTexture = createProStorageTexture(width, height, 'rgba16float');
      fxColorTexture = createProStorageTexture(width, height, 'rgba16float');
      fxScratchTexture = createProStorageTexture(width, height, 'rgba16float');
      fxTempTexture = createProStorageTexture(width, height, 'rgba16float');
      state.sceneTextureView = sceneTexture.createView();
      state.sceneCopyTextureView = sceneCopyTexture.createView();
      state.sceneStorageView = sceneTexture.createView();
      state.focusStorageView = focusTexture.createView();
      state.gbufHit0View = gbufHit0.createView();
      state.gbufHit1View = gbufHit1.createView();
      state.gbufHit2View = gbufHit2.createView();
      state.gbufHit3View = gbufHit3.createView();
      state.litColorView = litColorTexture.createView();
      state.fxColorView = fxColorTexture.createView();
      state.fxScratchView = fxScratchTexture.createView();
      state.fxTempView = fxTempTexture.createView();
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
      getProBufferViews() {
        return {
          gbufHit0View: state.gbufHit0View,
          gbufHit1View: state.gbufHit1View,
          gbufHit2View: state.gbufHit2View,
          gbufHit3View: state.gbufHit3View,
          litColorView: state.litColorView,
          fxColorView: state.fxColorView,
          fxScratchView: state.fxScratchView,
          fxTempView: state.fxTempView,
          sceneOutView: state.sceneStorageView,
          focusOutView: state.focusStorageView,
        };
      },
      dispatchProRender(encoder, proPipelines, sceneBindGroup, proBufferBindGroups, proPassOptions = {}) {
        const passOrder = proPipelines.getDispatchOrder(proPassOptions);
        const wgX = Math.ceil(targetWidth / 8);
        const wgY = Math.ceil(targetHeight / 8);
        for (const passId of passOrder) {
          const pass = encoder.beginComputePass({ label: `pro-${passId}` });
          pass.setPipeline(proPipelines.pipelines[passId]);
          pass.setBindGroup(0, sceneBindGroup);
          pass.setBindGroup(1, proBufferBindGroups[passId]);
          pass.dispatchWorkgroups(wgX, wgY);
          pass.end();
        }
      },
      dispose: destroyFrameTextures,
    };
  }

  window.EngineWebGPUFrameTargets = { createWebGPUFrameTargets };
})();
