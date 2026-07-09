(function () {
  const { limitBitmapForTexture, viewCameraBasis } = window.EngineRHIUtils;
  const { createWebGPUSceneTextures } = window.EngineWebGPUTextures;
  const { createWebGPUSceneBuffers } = window.EngineWebGPUSceneBuffers;
  const { createWebGPURenderPipeline, createWebGPUPostPipelines } = window.EngineWebGPUPipelines;
  const { createWebGPUProRenderPipelines } = window.EngineWebGPUProPipelines;
  const { writeWebGPUUniforms } = window.EngineWebGPUUniforms;
  const { createWebGPUFrameTargets } = window.EngineWebGPUFrameTargets;

  async function createWebGPURHI(canvas, { maxSpheres, maxBoxes = 32, maxLineLights = 8, groundTextureURL, nightTextureURL, labTextureURLs, proRender = true, onStage }) {
    await onStage?.('WebGPU · init');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter not found');
    const adapterLimits = adapter.limits;
    const device = await adapter.requestDevice({
      requiredLimits: {
        maxStorageTexturesPerShaderStage: Math.min(
          8,
          adapterLimits.maxStorageTexturesPerShaderStage,
        ),
      },
    });
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('WebGPU context not found');

    const format = navigator.gpu.getPreferredCanvasFormat();
    const sceneFormat = 'rgba8unorm';
    context.configure({ device, format, alphaMode: 'opaque' });

    device.addEventListener('uncapturederror', (event) => {
      console.error('WebGPU uncaptured error:', event.error);
    });

    const uniformBufferSize = 25 * 16;
    const uniformData = new Float32Array(uniformBufferSize / 4);
    const uniformBuffers = Array.from({ length: 3 }, () => device.createBuffer({
      size: uniformBufferSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }));
    const postUniformData = new Float32Array(48);
    const postUniformBuffer = device.createBuffer({
      size: 192,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const sceneBuffers = createWebGPUSceneBuffers(device, { maxSpheres, maxBoxes, maxLineLights });
    await onStage?.('Loading textures');
    const sceneTextures = await createWebGPUSceneTextures(device, {
      groundTextureURL,
      nightTextureURL,
      labTextureURLs,
      characterTextureURLs: {
        color: 'assets/character/textures/spacesuit_3d_model_metallic.PNG',
        normal: 'assets/character/textures/Normal.png',
        metallic: 'assets/character/textures/spacesuit_3d_model_metallic.PNG',
        roughness: 'assets/character/textures/spacesuit_3d_model_roughness.PNG',
      },
      limitBitmapForTexture,
      onStage,
    });

    await onStage?.('Compiling shaders');
    let pipeline = null;
    let bindGroups = null;
    let standardPipelinePromise = null;

    async function ensureStandardPipeline() {
      if (pipeline) return { pipeline, bindGroups };
      if (!standardPipelinePromise) {
        standardPipelinePromise = (async () => {
          const renderPipeline = await createWebGPURenderPipeline(device, {
            maxSpheres,
            sceneFormat,
            sceneBuffers,
            sceneTextures,
            onStage,
          });
          pipeline = renderPipeline.pipeline;
          bindGroups = uniformBuffers.map(renderPipeline.createSceneBindGroup);
          return { pipeline, bindGroups };
        })();
      }
      return standardPipelinePromise;
    }

    if (!proRender) {
      await ensureStandardPipeline();
    } else if (typeof onStage === 'function') {
      await onStage('Standard Render · deferred (Pro Render on)');
    }

    await onStage?.('Compiling Pro Render passes…');
    const proPipelines = await createWebGPUProRenderPipelines(device, {
      maxSpheres,
      sceneBuffers,
      sceneTextures,
      onStage,
    });
    const proSceneBindGroups = uniformBuffers.map(proPipelines.createSceneBindGroup);
    let proBufferBindGroups = null;
    let outputDofPromise = null;
    let reflectionCompilePromise = null;

    function ensureReflectionPasses() {
      if (proPipelines.hasReflectionPasses()) {
        return Promise.resolve();
      }
      if (!reflectionCompilePromise) {
        reflectionCompilePromise = proPipelines.compileReflectionPasses().catch((error) => {
          reflectionCompilePromise = null;
          throw error;
        });
      }
      return reflectionCompilePromise;
    }

    function needsOutputDof(frame) {
      return (frame.dofMode > 0.5) && (frame.aperture > 0.0001);
    }

    function ensureOutputDofPipeline() {
      if (proPipelines.hasOutputDof()) {
        return Promise.resolve();
      }
      if (!outputDofPromise) {
        outputDofPromise = proPipelines.ensureOutputDof().catch((error) => {
          outputDofPromise = null;
          throw error;
        });
      }
      return outputDofPromise;
    }
    proPipelines.compileReflectionPasses().catch((error) => {
      console.error('Pro Render reflection passes compile failed:', error);
    });
    const postPipelines = await createWebGPUPostPipelines(device, {
      sceneFormat,
      canvasFormat: format,
      onStage,
    });
    const {
      postBindGroupLayout,
      postPipeline,
      blitBindGroupLayout,
      blitPipeline,
      blitSampler,
    } = postPipelines;

    const targets = createWebGPUFrameTargets({
      device,
      context,
      canvas,
      sceneFormat,
      postBindGroupLayout,
      blitBindGroupLayout,
      blitSampler,
      postUniformBuffer,
    });

    const characterPass = window.EngineCharacterPass
      ? await window.EngineCharacterPass.createWebGPUPass(device, sceneFormat)
      : null;
    if (characterPass?.setTextureViews) {
      characterPass.setTextureViews({
        color: sceneTextures.characterColorView,
        normal: sceneTextures.characterNormalView,
        metallic: sceneTextures.characterMetallicView,
        roughness: sceneTextures.characterRoughnessView,
      });
    }

    let frame = null;
    let encoder = null;

    return {
      backend: 'webgpu',
      ensureStandardPipeline,
      ensureOutputDofPipeline,
      dispose() {
        for (const buffer of uniformBuffers) buffer.destroy();
        postUniformBuffer.destroy();
        sceneBuffers.dispose();
        sceneTextures.dispose();
        targets.dispose();
        device.destroy();
      },
      resize(canvasWidth, canvasHeight, renderWidth, renderHeight) {
        context.configure({ device, format, alphaMode: 'opaque' });
        targets.ensurePostTextures(renderWidth || canvasWidth || canvas.width, renderHeight || canvasHeight || canvas.height);
        proBufferBindGroups = proPipelines.createProBufferBindGroups(targets.getProBufferViews());
      },
      updateTerrainTile(sample) {
        sceneTextures.updateTerrainTile(sample);
      },
      setScene(scene) {
        if (frame) frame.characterShadow = scene.characterShadow || null;
        sceneBuffers.setScene(frame, scene);
      },
      beginFrame(nextFrame) {
        frame = nextFrame;
        frame.sphereCount = 0;
        frame.boxCount = 0;
        encoder = device.createCommandEncoder();
        targets.beginFrame(frame);
      },
      drawView(view) {
        const viewSlot = targets.nextViewSlot(uniformBuffers.length);
        writeWebGPUUniforms({
          device,
          viewCameraBasis,
          uniformData,
          frame,
          view,
          buffer: uniformBuffers[viewSlot],
          terrainTileUniform: sceneTextures.terrainTileUniform,
        });

        const useProRender = frame.proRender > 0.5;
        if (useProRender) {
          if (!proBufferBindGroups) {
            proBufferBindGroups = proPipelines.createProBufferBindGroups(targets.getProBufferViews());
          }
          if (!proPipelines.hasReflectionPasses()) {
            ensureReflectionPasses().catch((error) => {
              console.error('Pro Render reflection passes compile failed:', error);
            });
          }
          let outputPassId = 'output';
          if (needsOutputDof(frame)) {
            if (proPipelines.hasOutputDof()) {
              outputPassId = 'outputDof';
            } else {
              ensureOutputDofPipeline().catch((error) => {
                console.error('Pro Render outputDof compile failed:', error);
              });
            }
          }
          targets.dispatchProRender(
            encoder,
            proPipelines,
            proSceneBindGroups[viewSlot],
            proBufferBindGroups,
            { outputPassId },
          );
          targets.markViewDrawn();
          return;
        }

        if (!pipeline) {
          ensureStandardPipeline().catch((error) => {
            console.error('Standard Render pipeline compile failed:', error);
          });
          return;
        }
        const shouldClear = targets.state.firstPass;
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: targets.state.sceneTextureView,
              loadOp: shouldClear ? 'clear' : 'load',
              storeOp: 'store',
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
            },
            {
              view: targets.state.focusTextureView,
              loadOp: shouldClear ? 'clear' : 'load',
              storeOp: 'store',
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
            },
          ],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroups[viewSlot]);
        pass.setViewport(view.x, view.y, view.width, view.height, 0, 1);
        pass.setScissorRect(view.x, view.y, view.width, view.height);
        pass.draw(6, 1, 0, 0);
        pass.end();
        targets.markViewDrawn();
      },
      uploadCharacterMesh(mesh) {
        if (characterPass) return characterPass.uploadMesh(mesh);
        return Promise.resolve();
      },
      drawCharacter(drawState, viewport, lighting, shadow = null) {
        if (!frame || !characterPass || frame.characterInRayScene) return;
        if (!drawState || !lighting) return;
        frame.characterDraw = { state: drawState, viewport, lighting, shadow };
      },
      endFrame() {
        postUniformData[0] = targets.state.targetWidth;
        postUniformData[1] = targets.state.targetHeight;
        postUniformData[2] = frame.computePostMode;
        postUniformData[3] = frame.computeSharpness;
        postUniformData[4] = frame.frameGenerationMode || 0;
        postUniformData[5] = frame.skipSceneRender ? 1 : 0;
        postUniformData[6] = frame.frameGenerationMotionX || 0;
        postUniformData[7] = frame.frameGenerationMotionY || 0;
        postUniformData[8] = frame.frameAlpha;
        postUniformData[9] = frame.resetMotionBlur ? 1 : 0;
        postUniformData[10] = frame.dofMode || 0;
        postUniformData[11] = frame.frameGenerationRadialMotion || 0;
        postUniformData[12] = frame.motionBlurAmount || 0;
        postUniformData[13] = frame.pathDenoise || 0;
        postUniformData[14] = frame.fov || 60;
        postUniformData[15] = 0;
        const cam = frame.postCamera;
        if (cam) {
          postUniformData[16] = cam.camPos.x;
          postUniformData[17] = cam.camPos.y;
          postUniformData[18] = cam.camPos.z;
          postUniformData[20] = cam.camForward.x;
          postUniformData[21] = cam.camForward.y;
          postUniformData[22] = cam.camForward.z;
          postUniformData[24] = cam.camRight.x;
          postUniformData[25] = cam.camRight.y;
          postUniformData[26] = cam.camRight.z;
          postUniformData[28] = cam.camUp.x;
          postUniformData[29] = cam.camUp.y;
          postUniformData[30] = cam.camUp.z;
          postUniformData[32] = cam.prevCamPos.x;
          postUniformData[33] = cam.prevCamPos.y;
          postUniformData[34] = cam.prevCamPos.z;
          postUniformData[36] = cam.prevForward.x;
          postUniformData[37] = cam.prevForward.y;
          postUniformData[38] = cam.prevForward.z;
          postUniformData[40] = cam.prevRight.x;
          postUniformData[41] = cam.prevRight.y;
          postUniformData[42] = cam.prevRight.z;
          postUniformData[44] = cam.prevUp.x;
          postUniformData[45] = cam.prevUp.y;
          postUniformData[46] = cam.prevUp.z;
        }
        device.queue.writeBuffer(postUniformBuffer, 0, postUniformData);

        if (frame.characterDraw && characterPass && !frame.characterInRayScene) {
          targets.copySceneForCharacter(encoder);
          if (characterPass.setSceneReflectionView) {
            characterPass.setSceneReflectionView(targets.state.sceneCopyTextureView);
          }
          if (characterPass.setSceneDepthView) {
            characterPass.setSceneDepthView(targets.state.focusTextureView);
          }
          characterPass.draw(
            encoder,
            targets.state.sceneTextureView,
            frame.characterDraw.state,
            frame.characterDraw.viewport,
            frame.characterDraw.lighting,
            frame.characterDraw.shadow,
          );
        }

        const computePass = encoder.beginComputePass();
        computePass.setPipeline(postPipeline);
        computePass.setBindGroup(0, targets.state.postBindGroup);
        computePass.dispatchWorkgroups(Math.ceil(targets.state.targetWidth / 8), Math.ceil(targets.state.targetHeight / 8));
        computePass.end();

        const blitPass = encoder.beginRenderPass({
          colorAttachments: [{
            view: targets.state.canvasTextureView,
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          }],
        });
        blitPass.setPipeline(blitPipeline);
        blitPass.setBindGroup(0, targets.state.blitBindGroup);
        blitPass.draw(6, 1, 0, 0);
        blitPass.end();

        targets.copyPostToHistory(encoder);
        device.queue.submit([encoder.finish()]);
      },
    };
  }

  window.EngineWebGPURHI = { createWebGPURHI };
})();
