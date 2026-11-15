(function () {
  function createWebGPUFrameTargets(options) {
    const {
      device,
      context,
      canvas,
      sceneFormat,
      postBindGroupLayout,
      tileBindGroupLayout,
      blitBindGroupLayout,
      blitSampler,
      postUniformBuffers,
      blitUniformBuffer,
      primaryReadback = false,
      fxTempReadback = false,
    } = options;
    if (typeof fxTempReadback !== 'boolean') throw TypeError('fxTempReadback must be boolean');
    // Snapshot buffers: one per stereo/compare view (avoids same-buffer write-before-submit).
    const postBuffers = Array.isArray(postUniformBuffers)
      ? postUniformBuffers
      : [postUniformBuffers];
    const TILE_SIZE = 16;
    let targetWidth = 0;
    let targetHeight = 0;
    let generation = 0;
    let tileWidth = 0;
    let tileHeight = 0;
    let sceneTexture = null;
    let focusTexture = null;
    let postTexture = null;
    let prevPostTexture = null;
    let accumTexture = null;
    let admittedPostTexture = null;
    let admittedAccumTexture = null;
    let admittedBlitBindGroup = null;
    let sceneCopyTexture = null;
    let focusCopyTexture = null;
    let velTileA = null;
    let velTileB = null;
    let velTileAltA = null;
    let velTileAltB = null;
    let gbufHit0 = null;
    let rigidSceneHit0 = null;
    let gbufHit1 = null;
    let gbufHit2 = null;
    let gbufHit3 = null;
    let litColorTexture = null;
    let fxColorTexture = null;
    let fxScratchTexture = null;
    let fxTempTexture = null;
    let fxTempReadbackReady = false;
    let characterDepthTexture = null;
    let viewPassIndex = 0;
    let currentViewSlot = 0;
    let glassTransport = null;
    let primaryGlassDemandOwner = null;
    let specularTransport = null;
    const directTransports = new Map();
    let glossyTransport = null;
    let aerialField = null;
    let aerialComparison = null, comparisonFrameSerial = 0;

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
      characterDepthView: null,
      sceneStorageView: null,
      focusStorageView: null,
      focusTextureView: null,
      postTextureView: null,
      prevPostTextureView: null,
      accumTextureView: null,
      postBindGroup: null,
      postBindGroups: [],
      tileMaxBindGroup: null,
      tileMaxBindGroups: [],
      tileNeighborBindGroup: null,
      tileNeighborBindGroups: [],
      blitBindGroup: null,
      firstPass: true,
      get targetWidth() { return targetWidth; },
      get targetHeight() { return targetHeight; },
      get generation() { return generation; },
      get tileWidth() { return tileWidth; },
      get tileHeight() { return tileHeight; },
    };

    function destroyFrameTextures() {
      fxTempReadbackReady = false;
      glassTransport?.dispose(); glassTransport = null;
      primaryGlassDemandOwner?.dispose(); primaryGlassDemandOwner = null;
      specularTransport?.dispose(); specularTransport = null;
      for (const owner of new Set(directTransports.values())) owner.dispose();
      directTransports.clear();
      glossyTransport?.dispose(); glossyTransport = null;
      aerialField?.dispose(); aerialField = null;
      if (sceneTexture) sceneTexture.destroy();
      if (focusTexture) focusTexture.destroy();
      if (postTexture) postTexture.destroy();
      if (prevPostTexture) prevPostTexture.destroy();
      if (accumTexture) accumTexture.destroy();
      admittedPostTexture?.destroy(); admittedPostTexture = null;
      admittedAccumTexture?.destroy(); admittedAccumTexture = null;
      admittedBlitBindGroup = null;
      if (sceneCopyTexture) sceneCopyTexture.destroy();
      if (focusCopyTexture) {
        focusCopyTexture.destroy();
        focusCopyTexture = null;
      }
      if (velTileA) velTileA.destroy();
      if (velTileB) velTileB.destroy();
      if (velTileAltA) velTileAltA.destroy();
      if (velTileAltB) velTileAltB.destroy();
      if (gbufHit0) gbufHit0.destroy();
      if (rigidSceneHit0) {rigidSceneHit0.destroy();rigidSceneHit0=null;}
      if (gbufHit1) gbufHit1.destroy();
      if (gbufHit2) gbufHit2.destroy();
      if (gbufHit3) gbufHit3.destroy();
      if (litColorTexture) litColorTexture.destroy();
      if (fxColorTexture) fxColorTexture.destroy();
      if (fxScratchTexture) fxScratchTexture.destroy();
      if (fxTempTexture) fxTempTexture.destroy();
      if (characterDepthTexture) characterDepthTexture.destroy();
    }

    function createProStorageTexture(width, height, format, renderAttachment = false, extraUsage = 0) {
      return device.createTexture({
        size: [width, height],
        format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING
          | (renderAttachment ? GPUTextureUsage.RENDER_ATTACHMENT : 0) | extraUsage,
      });
    }

    function ensurePostTextures(width, height) {
      if (width === targetWidth && height === targetHeight && sceneTexture && postTexture) return;
      targetWidth = width;
      targetHeight = height;
      generation++;
      tileWidth = Math.max(1, Math.ceil(width / TILE_SIZE));
      tileHeight = Math.max(1, Math.ceil(height / TILE_SIZE));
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
          | GPUTextureUsage.STORAGE_BINDING
          | GPUTextureUsage.COPY_SRC,
      });
      postTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      });
      prevPostTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      });
      accumTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      });
      sceneCopyTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      // Low-res dual velocity tiles (ceil(res/16)): dominant + non-collinear second.
      // Lifetime matches other frame targets; never allocate full-res extras.
      velTileA = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      velTileB = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      velTileAltA = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      velTileAltB = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      gbufHit0 = createProStorageTexture(width, height, 'rgba32float', true, GPUTextureUsage.COPY_SRC);
      gbufHit1 = createProStorageTexture(width, height, 'rgba16float', true,
        primaryReadback ? GPUTextureUsage.COPY_SRC : 0);
      gbufHit2 = createProStorageTexture(width, height, 'rgba16float', true,
        primaryReadback ? GPUTextureUsage.COPY_SRC : 0);
      gbufHit3 = createProStorageTexture(width, height, 'rgba16float', true);
      litColorTexture = createProStorageTexture(width, height, 'rgba16float');
      fxColorTexture = createProStorageTexture(width, height, 'rgba16float', true, GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST);
      characterDepthTexture = device.createTexture({
        size: [width, height], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      state.characterDepthView = characterDepthTexture.createView();
      const transferUsage = GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      fxScratchTexture = createProStorageTexture(width, height, 'rgba16float', false, transferUsage);
      fxTempTexture = createProStorageTexture(width, height, 'rgba16float', false, transferUsage);
      fxTempReadbackReady = true;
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
      // Depth sample for monolithic character must not alias the focus color attachment.
      focusCopyTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      state.focusCopyTextureView = focusCopyTexture.createView();
      state.postTextureView = postTexture.createView();
      state.prevPostTextureView = prevPostTexture.createView();
      state.accumTextureView = accumTexture.createView();
      const velTileAView = velTileA.createView();
      const velTileBView = velTileB.createView();
      const velTileAltAView = velTileAltA.createView();
      const velTileAltBView = velTileAltB.createView();
      state.postBindGroups = postBuffers.map((buf) => device.createBindGroup({
        layout: postBindGroupLayout,
        entries: [
          { binding: 0, resource: state.sceneTextureView },
          { binding: 1, resource: state.postTextureView },
          { binding: 2, resource: { buffer: buf } },
          { binding: 3, resource: state.prevPostTextureView },
          { binding: 4, resource: state.accumTextureView },
          { binding: 5, resource: state.focusTextureView },
          { binding: 6, resource: velTileBView },
          { binding: 7, resource: velTileAltBView },
        ],
      }));
      state.postBindGroup = state.postBindGroups[0];
      state.tileMaxBindGroups = postBuffers.map((buf) => device.createBindGroup({
        layout: tileBindGroupLayout,
        entries: [
          { binding: 0, resource: state.focusTextureView },
          { binding: 1, resource: velTileAView },
          { binding: 2, resource: { buffer: buf } },
          { binding: 3, resource: state.focusTextureView },
          { binding: 4, resource: velTileAltAView },
        ],
      }));
      state.tileMaxBindGroup = state.tileMaxBindGroups[0];
      state.tileNeighborBindGroups = postBuffers.map((buf) => device.createBindGroup({
        layout: tileBindGroupLayout,
        entries: [
          { binding: 0, resource: velTileAView },
          { binding: 1, resource: velTileBView },
          { binding: 2, resource: { buffer: buf } },
          { binding: 3, resource: velTileAltAView },
          { binding: 4, resource: velTileAltBView },
        ],
      }));
      state.tileNeighborBindGroup = state.tileNeighborBindGroups[0];
      state.blitBindGroup = device.createBindGroup({
        layout: blitBindGroupLayout,
        entries: [
          { binding: 0, resource: blitSampler },
          { binding: 1, resource: state.postTextureView },
          { binding: 2, resource: { buffer: blitUniformBuffer } },
        ],
      });
    }

    return {
      requestAerialComparison() {
        aerialComparison ||= window.EngineWebGPUAerialComparison.create({ device,
          createFieldOwner: () => window.EngineWebGPUAerialField.create({ device }),
          analyze: window.EngineHDRPairStats.analyze });
        return aerialComparison.request();
      },
      getAerialComparisonStatus() { return aerialComparison?.getStatus() ?? { state: 'unrequested' }; },
      afterAerialComparisonSubmit() { aerialComparison?.submitted(); },
      abortAerialComparison(error) { aerialComparison?.abortUnsubmitted(error); },
      closeAerialComparison() { return aerialComparison?.close(); },
      getFxTempReadbackTexture() {
        if (!fxTempReadback || !fxTempReadbackReady) throw Error('FX temp readback is not enabled/ready');
        return { texture: fxTempTexture, width: targetWidth, height: targetHeight, generation, format: 'rgba16float' };
      },
      getPrimaryReadbackTextures() {
        if (!primaryReadback || !gbufHit0 || !gbufHit2) throw Error('Primary hit readback is not enabled/ready');
        return { hit0: gbufHit0, hit1: gbufHit1, hit2: gbufHit2, width: targetWidth, height: targetHeight, generation };
      },
      copyMetricDepthForCharacter(encoder) {
        if(!rigidSceneHit0)rigidSceneHit0=device.createTexture({label:'rigid-scene-hit0',
          size:[targetWidth,targetHeight],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
        encoder.copyTextureToTexture({texture:gbufHit0},{texture:rigidSceneHit0},[targetWidth,targetHeight]);
        return rigidSceneHit0.createView();
      },
      state,
      ensurePostTextures,
      beginFrame(frame) {
        comparisonFrameSerial++;
        ensurePostTextures(frame.renderWidth || canvas.width, frame.renderHeight || canvas.height);
        state.canvasTextureView = context.getCurrentTexture().createView();
        state.firstPass = true;
        viewPassIndex = 0;
        glassTransport?.beginFrame();
        primaryGlassDemandOwner?.beginFrame();
        specularTransport?.beginFrame();
        for (const owner of new Set(directTransports.values())) owner.beginFrame();
        glossyTransport?.beginFrame();
      },
      nextViewSlot(uniformBufferCount) {
        const slot = viewPassIndex % uniformBufferCount;
        currentViewSlot = slot;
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
      copyFocusForCharacter(encoder) {
        encoder.copyTextureToTexture(
          { texture: focusTexture },
          { texture: focusCopyTexture },
          [targetWidth, targetHeight],
        );
      },
      getWaterAdmissionViews() {
        if (!admittedPostTexture) {
          const create = label => device.createTexture({ label, size: [targetWidth, targetHeight], format: 'rgba16float',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
          let output, history;
          try {
            output = create('frame-admitted-post'); history = create('frame-admitted-accum');
            admittedBlitBindGroup = device.createBindGroup({ layout: blitBindGroupLayout, entries: [
              { binding: 0, resource: blitSampler }, { binding: 1, resource: output.createView() },
              { binding: 2, resource: { buffer: blitUniformBuffer } },
            ] });
          } catch (error) { output?.destroy(); history?.destroy(); throw error; }
          admittedPostTexture = output; admittedAccumTexture = history;
        }
        return { candidate: state.postTextureView, previous: state.prevPostTextureView,
          accumulated: state.accumTextureView, output: admittedPostTexture.createView(),
          history: admittedAccumTexture.createView(), blitBindGroup: admittedBlitBindGroup };
      },
      copyPostToHistory(encoder, admitted = false) {
        if (admitted && (!admittedPostTexture || !admittedAccumTexture)) throw new Error('Frame admission targets required');
        encoder.copyTextureToTexture({ texture: admitted ? admittedPostTexture : postTexture }, { texture: prevPostTexture }, [targetWidth, targetHeight]);
        encoder.copyTextureToTexture({ texture: admitted ? admittedAccumTexture : postTexture }, { texture: accumTexture }, [targetWidth, targetHeight]);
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
      getDofTextures() { return { depth: gbufHit0, color: fxScratchTexture, target: fxTempTexture, material: gbufHit2, motion: focusTexture }; },
      getLocalFogTextures() { return { color: fxColorTexture, depth: gbufHit0 }; },
      copyLateRasterAtmosphereInput(encoder,{x,y,width,height}) {
        if(![x,y,width,height].every(Number.isSafeInteger)||x<0||y<0||width<1||height<1||x+width>targetWidth||y+height>targetHeight)
          throw RangeError('Late raster atmosphere viewport');
        encoder.copyTextureToTexture({texture:fxColorTexture,origin:[x,y,0]},
          {texture:fxTempTexture,origin:[x,y,0]},[width,height]);
      },
      getOpticalOutputTargets() { return { scene: sceneTexture, focus: focusTexture }; },
      dispatchProRender(encoder, proPipelines, sceneBindGroup, proBufferBindGroups, proPassOptions = {}) {
        if (proPassOptions.encodeSeededPrimary !== undefined && typeof proPassOptions.encodeSeededPrimary !== 'function')
          throw TypeError('Seeded primary encoder must be a function');
        if (proPassOptions.encodeSeededPrimary && proPassOptions.encodePrimarySurfaces)
          throw Error('Seeded primary cannot mix with late primary surface producers');
        if (proPassOptions.outputBindGroup && !proPassOptions.outputOnly) throw Error('Resolved DOF binding requires output-only dispatch');
        if(proPassOptions.deferOutput!==undefined&&typeof proPassOptions.deferOutput!=='boolean')throw TypeError('Pro deferOutput must be boolean');
        if(proPassOptions.deferOutput&&proPassOptions.outputOnly)throw Error('Cannot defer output-only dispatch');
        const plan = proPassOptions.outputOnly
          ? { passes: [proPassOptions.outputPassId || 'output'], atmosphereInput: null }
          : proPipelines.getDispatchPlan?.(proPassOptions)
            ?? { passes: proPipelines.getDispatchOrder(proPassOptions), atmosphereInput: 'fxTemp' };
        const passOrder = plan.passes;
        if (!proPassOptions.outputOnly && aerialComparison?.getStatus().state === 'requested'
            && !passOrder.includes('atmosphere')) {
          aerialComparison.abortUnsubmitted(Error('Aerial comparison needs a canonical atmosphere view'));
        }
        // Constrain every Pro pass to the active view rectangle (stereo/compare).
        // Shader proPixelCoord maps local gid → shared pixel via uEyeOffsetX.
        const viewWidth = Math.max(1, proPassOptions.viewWidth ?? targetWidth);
        const viewHeight = Math.max(1, proPassOptions.viewHeight ?? targetHeight);
        const viewOffsetX = proPassOptions.viewOffsetX ?? 0;
        const glossyCopyWidth = proPassOptions.viewWidth ?? targetWidth;
        const glossyCopyHeight = proPassOptions.viewHeight ?? targetHeight;
        if (passOrder.includes('glossyCopy') || passOrder.includes('indirectCopy')) {
          for (const [name, value] of [
            ['viewOffsetX', viewOffsetX], ['viewWidth', glossyCopyWidth], ['viewHeight', glossyCopyHeight],
          ]) {
            const minimum = name === 'viewOffsetX' ? 0 : 1;
            if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError(`glossyCopy: invalid ${name}`);
          }
          if (viewOffsetX + glossyCopyWidth > targetWidth || glossyCopyHeight > targetHeight) {
            throw new RangeError('glossyCopy: view outside target');
          }
        }
        const wgX = Math.ceil(viewWidth / 8);
        const wgY = Math.ceil(viewHeight / 8);
        let canonicalPrimary = null;
        for (const passId of passOrder) {
          if(proPassOptions.deferOutput&&['output','outputDof'].includes(passId))continue;
          if (passId === 'direct') {
            const planKey = proPipelines.getDirectTransportPlanKey?.() ?? null;
            let directTransport = directTransports.get(planKey);
            if (!directTransport) {
              // Retain both plans: an older encoder may still reference either owner.
              if (directTransports.size >= 2) throw Error('Direct transport plan cache capacity exceeded');
              directTransport = proPipelines.createDirectTransportResources(targetWidth, targetHeight);
              directTransports.set(planKey, directTransport);
            }
            directTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.direct,
              viewWidth, viewHeight, currentViewSlot, {shadowMode:proPassOptions.directShadowMode,sourceDemand:proPassOptions.directSourceDemand});
            continue;
          }
          if (passId === 'glass') {
            glassTransport ||= proPipelines.createGlassTransportResources(targetWidth, targetHeight);
            // Without Specular's full write, atmosphereGlass reads the Glass
            // passthrough on ordinary pixels. Keep that path unchanged.
            const safePlan = !proPassOptions.midPassIds && passOrder.slice(0, 4).join() === 'trace,direct,glass,specular';
            let prepareIndirect;
            if (safePlan && proPipelines.primaryGlassDemandRuntime) {
              primaryGlassDemandOwner ||= window.EnginePrimaryGlassDemand.create({ device,
                runtime: proPipelines.primaryGlassDemandRuntime, targetWidth, targetHeight,
                waterEnabled: proPipelines.primaryGlassDemandWater });
              prepareIndirect = plan => primaryGlassDemandOwner.prepare({ encoder, plan, slot: currentViewSlot,
                hit0: state.gbufHit0View, hit2: state.gbufHit2View, viewOffsetX });
            }
            glassTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.glass,
              viewWidth, viewHeight, currentViewSlot, { prepareIndirect,
                indirectDepths: proPipelines.primaryGlassDemandRuntime?.dispatchDepths });
            continue;
          }
          if (passId === 'specular') {
            specularTransport ||= proPipelines.createSpecularTransportResources(targetWidth, targetHeight);
            specularTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.specular,
              viewWidth, viewHeight, currentViewSlot);
            continue;
          }
          if (passId === 'glossyCopy' || passId === 'indirectCopy') {
            const forward = passId === 'glossyCopy';
            encoder.copyTextureToTexture(
              { texture: forward ? fxTempTexture : fxScratchTexture, origin: [viewOffsetX, 0, 0] },
              { texture: forward ? fxScratchTexture : fxTempTexture, origin: [viewOffsetX, 0, 0] },
              [glossyCopyWidth, glossyCopyHeight],
            );
            continue;
          }
          if (passId === 'glossy') {
            glossyTransport ||= proPipelines.createGlossyTransportResources(targetWidth, targetHeight);
            glossyTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.glossy,
              viewWidth, viewHeight, currentViewSlot);
            continue;
          }
          if(passId==='atmosphere'&&proPassOptions.atmosphereSolarHistory){
            if(!proPipelines.ownsAtmosphereSolarHistory?.(proPassOptions.atmosphereSolarHistory.owner))
              throw Error('Solar atmosphere owner belongs to another renderer');
            if(proPassOptions.atmosphereSolarHistory.owner.tracksSceneContent&&(!canonicalPrimary
              ||!canonicalPrimary.pipeline
              ||canonicalPrimary.encoder!==encoder||canonicalPrimary.pipeline!==proPipelines.pipelines.trace
              ||canonicalPrimary.generation!==generation||canonicalPrimary.viewSlot!==currentViewSlot))
              throw Error('Tracked solar history requires current canonical primary producer');
            if(proPassOptions.atmosphereShadowMap||proPipelines.cooperativeAtmosphere
              ||aerialComparison?.getStatus().state==='requested'
              ||proPipelines.getAerialFieldRuntime?.(proPassOptions.aerialFieldView))
              throw Error('Solar history cannot mix with mapped/cooperative/field/comparison transport');
            window.EngineAtmosphereSolarHistory.encode(proPassOptions.atmosphereSolarHistory,{
              encoder,sceneBindGroup,atmosphereBindGroup:proPassOptions.outputBindGroup||(plan.atmosphereInput==='litColor'
                ?proBufferBindGroups.atmosphereDirect:plan.atmosphereInput==='fxScratch'
                  ?proBufferBindGroups.atmosphereGlass:proBufferBindGroups.atmosphere),
              targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX});
            continue;
          }
          if(passId==='atmosphere'&&proPassOptions.atmosphereShadowMap){
            if(!proPipelines.ownsAtmosphereShadowMap?.(proPassOptions.atmosphereShadowMap.owner))
              throw Error('Atmosphere shadow owner belongs to another renderer');
            if(proPipelines.cooperativeAtmosphere||aerialComparison?.getStatus().state==='requested'
              ||proPipelines.getAerialFieldRuntime?.(proPassOptions.aerialFieldView))
              throw Error('Mapped atmosphere cannot mix with cooperative/field/comparison transport');
            window.EngineAtmosphereShadowMap.encode(proPassOptions.atmosphereShadowMap,{
              encoder,sceneBindGroup,atmosphereBindGroup:proPassOptions.outputBindGroup||(plan.atmosphereInput==='litColor'
                ?proBufferBindGroups.atmosphereDirect:plan.atmosphereInput==='fxScratch'
                  ?proBufferBindGroups.atmosphereGlass:proBufferBindGroups.atmosphere),
              groupsX:wgX,groupsY:wgY});
            continue;
          }
          if (passId === 'atmosphere' && aerialComparison?.getStatus().state === 'requested') {
            try {
              const view = proPassOptions.aerialFieldView;
              if (!view?.atmosphereEnabled || view.cloudsEnabled || view.waterEnabled) {
                throw Error('Aerial comparison frame no longer has clear dry atmosphere');
              }
              aerialComparison.encode({ encoder, canonicalPipeline: proPipelines.pipelines.atmosphere,
                runtime: proPipelines.getAerialFieldComparisonRuntime(), sceneBindGroup,
                views: this.getProBufferViews(), input: plan.atmosphereInput,
                targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX,
                metadata: { serial: comparisonFrameSerial, generation, viewSlot: currentViewSlot,
                  source: proPipelines.reliefSourceCapability, view: proPassOptions.aerialFieldView } });
            } catch (error) { aerialComparison.abortUnsubmitted(error); }
          }
          const fieldRuntime = passId === 'atmosphere' ? proPipelines.getAerialFieldRuntime?.(proPassOptions.aerialFieldView) : null;
          if (fieldRuntime) {
            aerialField ||= window.EngineWebGPUAerialField.create({ device });
            aerialField.encode({ encoder, runtime: fieldRuntime, sceneBindGroup, views: this.getProBufferViews(),
              input: plan.atmosphereInput, targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX });
            continue;
          }
          if (passId === 'indirect' && proPassOptions.indirectContinuation && proPipelines.encodeIndirectContinuation?.({
            ...proPassOptions.indirectContinuation, encoder, views: this.getProBufferViews(),
            width: viewWidth, height: viewHeight, targetWidth, targetHeight,
          })) continue;
          if (passId === 'indirect' && proPassOptions.pointSkyIndirect && proPipelines.encodePointSkyIndirect?.({
            ...proPassOptions.pointSkyIndirect, encoder, sceneGroup:sceneBindGroup,
            indirectGroup:proBufferBindGroups.indirect, groupsX:wgX, groupsY:wgY,
          })) continue;
          if (passId === 'indirect' && proPassOptions.skyIndirect && proPipelines.encodeSkyIndirect?.({
            ...proPassOptions.skyIndirect, encoder, sceneGroup:sceneBindGroup,
            indirectGroup:proBufferBindGroups.indirect, groupsX:wgX, groupsY:wgY,
          })) continue;
          if (passId === 'indirect' && !proPipelines.pipelines.indirect)
            throw Error('Indirect resources unavailable and canonical fallback not ready; discard frame');
          if(proPipelines.hasSunLens?.(passId)&&!proPassOptions.sunLensBindGroup)
            throw Error('Sun lens transmission binding required');
          let seededPrimary = false;
          if (passId === 'trace' && proPassOptions.encodeSeededPrimary) {
            const result = proPassOptions.encodeSeededPrimary({
              encoder, sceneBindGroup, primaryBindGroup: proBufferBindGroups.trace,
              targetWidth, targetHeight, targetGeneration: generation, viewSlot: currentViewSlot,
              viewport: { x: viewOffsetX, y: 0, width: viewWidth, height: viewHeight },
            });
            if (result && typeof result.then === 'function') {
              Promise.resolve(result).catch(() => {});
              throw Error('Seeded primary encoding must finish synchronously');
            }
            if (typeof result !== 'boolean') throw TypeError('Seeded primary must report whether it encoded');
            seededPrimary = result;
          }
          if (!seededPrimary) {
            const pass = encoder.beginComputePass({ label: `pro-${passId}` });
            pass.setPipeline(proPipelines.pipelines[passId]);
            pass.setBindGroup(0, sceneBindGroup);
            const atmospherePass = passId === 'atmosphere' || passId === 'atmosphereClouds';
            pass.setBindGroup(1, proPassOptions.outputBindGroup || (atmospherePass && plan.atmosphereInput === 'litColor'
              ? proBufferBindGroups.atmosphereDirect : atmospherePass && plan.atmosphereInput === 'fxScratch'
                ? proBufferBindGroups.atmosphereGlass : proBufferBindGroups[atmospherePass ? 'atmosphere' : passId]));
            if(proPipelines.hasSunLens?.(passId)){
              pass.setBindGroup(2,proPassOptions.sunLensBindGroup);
            }
            if (passId === 'atmosphere' && proPipelines.cooperativeAtmosphere) {
              const grid = window.EngineShaderChunks.webgpuRay.getAtmosphereCooperativeDispatch(
                viewWidth, viewHeight, device.limits.maxComputeWorkgroupsPerDimension);
              pass.dispatchWorkgroups(grid.groupsX, grid.groupsY, grid.groupsZ);
            } else {
              pass.dispatchWorkgroups(wgX, wgY);
            }
            pass.end();
          }
          if(passId==='trace'&&proPassOptions.atmosphereSolarHistory?.owner?.tracksSceneContent)
            canonicalPrimary=seededPrimary||proPassOptions.encodePrimarySurfaces||proPassOptions.afterPrimaryTrace?null:Object.freeze({
            encoder,pipeline:proPipelines.pipelines.trace,generation,viewSlot:currentViewSlot,
          });
          // Primary material producers must finish before demand observation and lighting.
          // The callback borrows targets/encoder; it must not submit or retain them.
          if (passId === 'trace' && proPassOptions.encodePrimarySurfaces) {
            const result = proPassOptions.encodePrimarySurfaces({
            encoder,
            hitView: state.gbufHit0View, albedoView: state.gbufHit1View,
            materialView: state.gbufHit2View,
            targetWidth, targetHeight,
            viewport: { x: viewOffsetX, y: 0, width: viewWidth, height: viewHeight },
            });
            if (result && typeof result.then === 'function') {
              // Consume rejection, but abort this frame rather than race lighting.
              Promise.resolve(result).catch(() => {});
              throw Error('Primary surface encoding must finish synchronously');
            }
          }
          if (passId === 'trace') proPassOptions.afterPrimaryTrace?.({
            hit0: state.gbufHit0View, hit2: state.gbufHit2View,
            targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX,
          });
        }
      },
      dispose: destroyFrameTextures,
    };
  }

  window.EngineWebGPUFrameTargets = { createWebGPUFrameTargets };
})();
