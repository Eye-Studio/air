(function () {
  const { surface: VS_WGSL, shadow: SHADOW_WGSL } = window.EngineCharacterShaders;

  function packCoverageSampleIndex(raw) {
    const index = raw == null ? 0 : raw;
    if (!Number.isInteger(index) || index < 0 || index > 4) {
      throw new RangeError(`coverageSampleIndex must be an integer in 0..=4, got ${String(raw)}`);
    }
    return index;
  }

  async function loadGPUTexture(device, url, srgb = false, flipY = false) {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    const bitmap = await createImageBitmap(img, { premultiplyAlpha: 'none' });
    const texture = device.createTexture({
      size: [bitmap.width, bitmap.height],
      format: srgb ? 'rgba8unorm-srgb' : 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture(
      { source: bitmap, flipY },
      { texture },
      [bitmap.width, bitmap.height],
    );
    bitmap.close();
    return texture;
  }

  async function createWebGPUPass(device, format, { mappedUploads = false, proOnly = false } = {}) {
    if (typeof mappedUploads !== 'boolean') throw new TypeError('mappedUploads must be boolean');
    if (typeof proOnly !== 'boolean') throw new TypeError('proOnly must be boolean');
    const uploadPool = mappedUploads ? window.EngineMappedUploadPool.createMappedUploadPool(device, {
      onFailure: error => console.warn('[WebGPU] mapped character uploads disabled:', String(error?.message ?? error)),
    }) : null;
    let frameMappedUploadAllowed = false;
    let frameMappedDraws = 0;
    let mappedFrameCount = 0;
    const uniformSize = 512;
    const uniformData = new Float32Array(uniformSize / 4);
    // Distinct uniform buffers per encoded draw — queue.writeBuffer is not a snapshot.
    const uniformPool = [];
    let frameUniformIndex = 0;
    const vertexComponents = [3, 3, 2, 3];
    const vertexLayouts = vertexComponents.map((components, shaderLocation) => ({
      arrayStride: components * 4,
      attributes: [{ shaderLocation, offset: 0, format: `float32x${components}` }],
    }));
    const texSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
    });
    const sceneSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });

    let pipeline = null;
    let proPipeline = null;
    let forestPipeline = null, forestProPipeline = null, forestLayout = null, forestDummy = null;
    const forestUniformPool = [];
    let forestUniformIndex = 0;
    let forestClosed = false, forestCascaded = false, forestRequestedCascade = null;
    let forestPreparation = null;
    let shadowPipeline = null;
    let vertexBuffers = [];
    let indexBuffer = null;
    let indexCount = 0;
    let indexFormat = 'uint16';
    let vertexCount = 0;
    let sourceVertexCount = 0;
    let gpuRemap = null;
    let staticUvs = null, staticUvRemap = null, staticUvCount = 0, staticUvReady = false;
    const vertexScratch = vertexComponents.map(() => new Float32Array(0));
    let ready = false;
    let colorTexture = null;
    let normalTexture = null;
    let metallicTexture = null;
    let roughnessTexture = null;
    let sceneTextureView = null;
    let focusTextureView = null;
    let fallbackSceneTexture = null;
    let fallbackFocusTexture = null;
    let externalColorView = null;
    let externalNormalView = null;
    let externalMetallicView = null;
    let externalRoughnessView = null;
    async function ensurePipeline() {
      if ((!proOnly && !pipeline) || !proPipeline) {
        const module = device.createShaderModule({ code: VS_WGSL, label: 'character-pass' });
        const compilationInfo = await module.getCompilationInfo();
        for (const message of compilationInfo.messages) {
          if (message.type === 'error') {
            console.error(`Character WGSL ${message.lineNum}:${message.linePos}: ${message.message}`);
          }
        }
        const descriptor = {
          layout: pipelineLayout,
          vertex: {
            module,
            entryPoint: 'vsMain',
            buffers: vertexLayouts,
          },
          fragment: {
            module,
            entryPoint: 'fsMain',
            targets: [{ format }, { format: 'rgba16float' }],
          },
          // Verify against the posed mesh and the actual browser view basis.
          // Browser +Y ray-matched projection makes exterior faces clockwise.
          primitive: { topology: 'triangle-list', cullMode: 'back', frontFace: 'cw' },
          depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
        };
        if (!proOnly && !pipeline) pipeline = await device.createRenderPipelineAsync(descriptor);
        if (!proPipeline) proPipeline = await device.createRenderPipelineAsync({
          ...descriptor,
          label: 'character-pro-hdr',
          fragment: { module, entryPoint: 'fsPro', targets: [
            { format: 'rgba16float' }, { format: 'rgba32float' }, { format: 'rgba16float' },
          ] },
        });
      }
      if (!proOnly && !shadowPipeline) {
        const shadowModule = device.createShaderModule({ code: SHADOW_WGSL, label: 'character-shadow-pass' });
        const shadowInfo = await shadowModule.getCompilationInfo();
        for (const message of shadowInfo.messages) {
          if (message.type === 'error') {
            console.error(`CharacterShadow WGSL ${message.lineNum}:${message.linePos}: ${message.message}`);
          }
        }
        shadowPipeline = await device.createRenderPipelineAsync({
          layout: pipelineLayout,
          vertex: {
            module: shadowModule,
            entryPoint: 'vsMain',
            buffers: [vertexLayouts[0]],
          },
          fragment: {
            module: shadowModule,
            entryPoint: 'fsMain',
            targets: [{
              format,
              blend: {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            }],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none', frontFace: 'ccw' },
        });
      }
    }

    function nextUniformBuffer() {
      if (frameUniformIndex >= uniformPool.length) {
        uniformPool.push(device.createBuffer({
          size: uniformSize,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        }));
      }
      return uniformPool[frameUniformIndex++];
    }

    function rebuildBindGroup(uniformBufferOverride = null) {
      const colorView = externalColorView || colorTexture?.createView();
      const normalView = externalNormalView || normalTexture?.createView();
      const metallicView = externalMetallicView || metallicTexture?.createView();
      const roughnessView = externalRoughnessView || roughnessTexture?.createView();
      const ub = uniformBufferOverride || uniformPool[0];
      if (!colorView || !normalView || !metallicView || !roughnessView || !sceneTextureView || !focusTextureView || !ub) return null;
      return device.createBindGroup({
        layout: bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: ub } },
          { binding: 1, resource: texSampler },
          { binding: 2, resource: colorView },
          { binding: 3, resource: normalView },
          { binding: 4, resource: metallicView },
          { binding: 5, resource: roughnessView },
          { binding: 6, resource: sceneTextureView },
          { binding: 7, resource: sceneSampler },
          { binding: 8, resource: focusTextureView },
        ],
      });
    }

    function writeVertexStream(slot, data, length, timings, encoder) {
      if (uploadPool && frameMappedUploadAllowed && encoder) {
        if (data.length < length) throw new RangeError('Character upload stream is truncated');
        const start = timings ? performance.now() : 0;
        if (uploadPool.upload(encoder, vertexBuffers[slot], 0, data.subarray(0, length))) {
          if (timings) timings['upload-stage-copy'] = (timings['upload-stage-copy'] || 0) + performance.now() - start;
          return;
        }
      }
      const start = timings ? performance.now() : 0;
      device.queue.writeBuffer(vertexBuffers[slot], 0, data, 0, length);
      if (timings) timings['upload-write'] = (timings['upload-write'] || 0) + performance.now() - start;
    }

    function uploadVertexStream(slot, input, remap, compactCount, timings = null, encoder = null) {
      if (!remap && Object.prototype.toString.call(input) === '[object Float32Array]') {
        // Keep the original typed-array view/offset; no CPU interleaved copy.
        writeVertexStream(slot, input, sourceVertexCount * vertexComponents[slot], timings, encoder);
        return;
      }
      const components = vertexComponents[slot];
      const count = remap ? compactCount : sourceVertexCount;
      const length = count * components;
      if (vertexScratch[slot].length !== length) vertexScratch[slot] = new Float32Array(length);
      const data = vertexScratch[slot];
      const start = timings ? performance.now() : 0;
      for (let i = 0; i < count; i++) {
        const src = (remap ? remap[i] : i) * components, dst = i * components;
        for (let component = 0; component < components; component++) data[dst + component] = input[src + component];
      }
      const packed = timings ? performance.now() : 0;
      writeVertexStream(slot, data, data.length, timings, encoder);
      if (timings) {
        timings['upload-pack'] = (timings['upload-pack'] || 0) + packed - start;
      }
    }

    function bindVertexStreams(pass, count = vertexBuffers.length) {
      for (let slot = 0; slot < count; slot++) pass.setVertexBuffer(slot, vertexBuffers[slot]);
    }

    return {
      beginFrame({mappedUploadAllowed = false} = {}) {
        forestUniformIndex = 0;
        frameUniformIndex = 0;
        frameMappedUploadAllowed = mappedUploadAllowed === true;
        frameMappedDraws = 0;
      },
      canStageFrame() {
        if (!uploadPool || !ready || !indexCount) return true;
        const count = gpuRemap ? vertexCount : sourceVertexCount;
        if (!(count > 0)) return true;
        const sizes = vertexComponents.filter((_,slot)=>slot!==2 || !staticUvs || !staticUvReady)
          .map(components=>count*components*4);
        return uploadPool.probeBatch(sizes) !== 'busy';
      },
      afterSubmit(encoder) {
        uploadPool?.afterSubmit(encoder);
        if (uploadPool?.snapshot && ++mappedFrameCount === 120) {
          console.info('[WebGPU] mapped character upload pool', JSON.stringify(uploadPool.snapshot()));
        }
      },
      abort(encoder) { uploadPool?.abort(encoder); },
      setTextureViews(views) {
        if (!views) return;
        externalColorView = views.color || null;
        externalNormalView = views.normal || null;
        externalMetallicView = views.metallic || null;
        externalRoughnessView = views.roughness || null;
      },
      prepareForestLighting({cascadedSunShadows=false}={}) {
        if(typeof cascadedSunShadows!=='boolean')return Promise.reject(TypeError('Boolean character cascade capability required'));
        if(forestClosed)return Promise.reject(Error('Forest character closed'));
        if(forestRequestedCascade!==null&&forestRequestedCascade!==cascadedSunShadows)return Promise.reject(Error('Forest character capability cannot change after preparation'));
        forestRequestedCascade=cascadedSunShadows;
        if(forestProPipeline)return Promise.resolve();
        if(forestPreparation)return forestPreparation;
        forestPreparation=(async()=>{
        const layout=device.createBindGroupLayout({entries:[
          {binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform',minBindingSize:cascadedSunShadows?320:240}},
          {binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'depth'}},
          ...(cascadedSunShadows?[{binding:2,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'depth'}}]:[]),
        ]});
        const module=device.createShaderModule({code:window.EngineForestCharacterLighting.shader(VS_WGSL,{cascadedSunShadows}),label:'forest-character'});
        const descriptor={layout:device.createPipelineLayout({bindGroupLayouts:[bindGroupLayout,layout]}),
          vertex:{module,entryPoint:'vsMain',buffers:vertexLayouts},
          primitive:{topology:'triangle-list',cullMode:'back',frontFace:'cw'},
          depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}};
        const pro=await device.createRenderPipelineAsync({...descriptor,
          fragment:{module,entryPoint:'fsPro',targets:[{format:'rgba16float'},{format:'rgba32float'},{format:'rgba16float'}]}});
        const mono=proOnly?null:await device.createRenderPipelineAsync({...descriptor,
          fragment:{module,entryPoint:'fsMain',targets:[{format},{format:'rgba16float'}]}});
        if(forestClosed)throw Error('Forest character closed during preparation');
        forestDummy=device.createTexture({size:[1,1],format:'depth32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT});
        forestLayout=layout;forestProPipeline=pro;forestPipeline=mono;forestCascaded=cascadedSunShadows;
        })().finally(()=>{forestPreparation=null;});
        return forestPreparation;
      },
      forestLightingReady() { return !forestClosed&&!!forestProPipeline&&(proOnly||!!forestPipeline); },
      async uploadMesh(mesh) {
        await ensurePipeline();
        gpuRemap = mesh.gpuRemap || null;
        sourceVertexCount = mesh.sourceVertexCount || mesh.vertexCount;
        vertexCount = mesh.vertexCount;
        for (const buffer of vertexBuffers) buffer.destroy();
        vertexBuffers = [];
        if (indexBuffer) indexBuffer.destroy();
        if (!externalColorView) {
          if (colorTexture) colorTexture.destroy();
          if (normalTexture) normalTexture.destroy();
          if (metallicTexture) metallicTexture.destroy();
          if (roughnessTexture) roughnessTexture.destroy();
        }
        try {
          for (const components of vertexComponents) vertexBuffers.push(device.createBuffer({
            size: Math.max(1, (gpuRemap ? vertexCount : sourceVertexCount)) * components * 4,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          }));
        } catch (error) {
          for (const buffer of vertexBuffers) buffer.destroy();
          vertexBuffers = [];
          throw error;
        }
        indexBuffer = device.createBuffer({
          size: mesh.indices.byteLength,
          usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(indexBuffer, 0, mesh.indices);
        staticUvs = mesh.staticUvs === true ? mesh.uvs : null;
        staticUvRemap = gpuRemap;
        staticUvCount = vertexCount;
        staticUvReady = false;
        if (staticUvs) {
          uploadVertexStream(2, staticUvs, staticUvRemap, staticUvCount);
          staticUvReady = true;
        }
        indexCount = mesh.indexCount;
        indexFormat = mesh.indices instanceof Uint32Array ? 'uint32' : 'uint16';
        if (!externalColorView) {
          const t = mesh.textures || {};
          colorTexture = await loadGPUTexture(device, t.color, true, true);
          normalTexture = await loadGPUTexture(device, t.normal, false, true);
          metallicTexture = await loadGPUTexture(device, t.metallic, false, true);
          roughnessTexture = await loadGPUTexture(device, t.roughness, false, true);
        }
        if (!sceneTextureView) {
          fallbackSceneTexture ||= device.createTexture({
            label: 'character-fallback-scene',
            size: [1, 1],
            format: 'rgba16float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          sceneTextureView = fallbackSceneTexture.createView();
        }
        if (!focusTextureView) {
          fallbackFocusTexture ||= device.createTexture({
            label: 'character-fallback-focus',
            size: [1, 1],
            format: 'rgba16float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          focusTextureView = fallbackFocusTexture.createView();
        }
        ready = true;
      },
      setSceneReflectionView(view) {
        sceneTextureView = view;
      },
      setSceneDepthView(view) {
        focusTextureView = view;
      },
      draw(encoder, textureView, focusView, drawState, viewport, lighting, shadow, proTargets = null, characterDepthView = proTargets?.characterDepthView, timings = null, forestLighting = null) {
        if (!ready || !indexCount || !(proOnly || proTargets ? proPipeline : pipeline) || !lighting) return;
        if (proOnly && !proTargets) throw new Error('Pro-only character surface requires proTargets');
        if (!characterDepthView) throw new Error('Character surface requires its own depth attachment');
        let forestGroup=null;
        if(forestLighting&&(proTargets?forestProPipeline:forestPipeline)){
          if(!(forestLighting.packet instanceof Float32Array)||forestLighting.packet.length!==(forestCascaded?80:60)||!forestLighting.packet.every(Number.isFinite))throw RangeError('Forest character receiver ABI');
          if(forestUniformIndex===forestUniformPool.length)forestUniformPool.push(device.createBuffer({size:forestCascaded?320:240,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
          const buffer=forestUniformPool[forestUniformIndex++];
          device.queue.writeBuffer(buffer,0,forestLighting.packet);
          forestGroup=device.createBindGroup({layout:forestLayout,entries:[
            {binding:0,resource:{buffer}},{binding:1,resource:forestLighting.view??forestDummy.createView()},
            ...(forestCascaded?[{binding:2,resource:forestLighting.nearView??forestDummy.createView()}]:[]),
          ]});
          lighting={...lighting,sunIntensity:lighting.rawDirectSun??lighting.sunIntensity};
        }
        if (uploadPool && frameMappedUploadAllowed && frameMappedDraws++ !== 0) {
          throw new Error('Mapped character upload experiment requires a single view');
        }
        uniformData.set(drawState.viewProjMatrix, 0);
        uniformData.set(drawState.modelMatrix, 16);
        uniformData[32] = lighting.sunDir.x;
        uniformData[33] = lighting.sunDir.y;
        uniformData[34] = lighting.sunDir.z;
        uniformData[35] = lighting.sunIntensity ?? 0;
        uniformData[36] = lighting.sunShadow ?? 1;
        uniformData[37] = lighting.ambient ?? 0.35;
        uniformData[38] = lighting.exposure ?? 1;
        // lighting.w was the ad-hoc screenYBias; projection now matches Pro rays exactly.
        uniformData[39] = lighting.materialDebug === 'normal-view' ? 3 : lighting.materialDebug === 'visor-mask' ? 2 : lighting.materialDebug === true ? 1 : 0;
        uniformData[76] = lighting.sceneExposure ?? lighting.exposure ?? 1;
        const localLights = lighting.localLights || [];
        const l0 = localLights[0] || null;
        const l1 = localLights[1] || null;
        const l2 = localLights[2] || null;
        uniformData[40] = l0?.pos?.x ?? 0;
        uniformData[41] = l0?.pos?.y ?? 0;
        uniformData[42] = l0?.pos?.z ?? 0;
        uniformData[43] = l0?.intensity ?? 0;
        uniformData[44] = l0?.color?.r ?? 0;
        uniformData[45] = l0?.color?.g ?? 0;
        uniformData[46] = l0?.color?.b ?? 0;
        uniformData[47] = 0;
        uniformData[48] = l1?.pos?.x ?? 0;
        uniformData[49] = l1?.pos?.y ?? 0;
        uniformData[50] = l1?.pos?.z ?? 0;
        uniformData[51] = l1?.intensity ?? 0;
        uniformData[52] = l1?.color?.r ?? 0;
        uniformData[53] = l1?.color?.g ?? 0;
        uniformData[54] = l1?.color?.b ?? 0;
        uniformData[55] = 0;
        uniformData[56] = l2?.pos?.x ?? 0;
        uniformData[57] = l2?.pos?.y ?? 0;
        uniformData[58] = l2?.pos?.z ?? 0;
        uniformData[59] = l2?.intensity ?? 0;
        uniformData[60] = l2?.color?.r ?? 0;
        uniformData[61] = l2?.color?.g ?? 0;
        uniformData[62] = l2?.color?.b ?? 0;
        uniformData[63] = 0;
        const shadowList = Array.isArray(shadow)
          ? shadow.filter((entry) => (entry?.opacity ?? 0) > 0.001)
          : ((shadow?.opacity ?? 0) > 0.001 ? [shadow] : []);
        const shadowBase = shadowList[0] || null;
        uniformData[64] = shadowBase?.planePoint?.x ?? 0;
        uniformData[65] = shadowBase?.planePoint?.y ?? 0;
        uniformData[66] = shadowBase?.planePoint?.z ?? 0;
        uniformData[67] = 0;
        uniformData[68] = shadowBase?.planeNormal?.x ?? 0;
        uniformData[69] = shadowBase?.planeNormal?.y ?? 1;
        uniformData[70] = shadowBase?.planeNormal?.z ?? 0;
        uniformData[71] = 0;
        uniformData[72] = shadowBase?.dir?.x ?? 0;
        uniformData[73] = shadowBase?.dir?.y ?? -1;
        uniformData[74] = shadowBase?.dir?.z ?? 0;
        uniformData[75] = shadowBase?.opacity ?? 0;
        const prevView = drawState.prevViewProjMatrix || drawState.viewProjMatrix;
        const prevModel = drawState.prevModelMatrix || drawState.modelMatrix;
        uniformData.set(prevView, 80);
        uniformData.set(prevModel, 96);
        uniformData[112] = viewport.width;
        uniformData[113] = viewport.height;
        uniformData[114] = drawState.motionValid ? 1 : 0;
        uniformData[115] = lighting.focusDist ?? 0;
        uniformData[116] = packCoverageSampleIndex(
          lighting.coverageSampleIndex ?? drawState.coverageSampleIndex,
        );
        uniformData[117] = viewport.x || 0;
        uniformData[118] = viewport.y || 0;
        uniformData[119] = 0;
        uniformData[77] = lighting.aperture ?? 0;

        // Snapshot uniforms into a distinct buffer so earlier encoded draws keep their eye.
        const drawUniformBuffer = nextUniformBuffer();
        let uniformStart = timings ? performance.now() : 0;
        device.queue.writeBuffer(drawUniformBuffer, 0, uniformData);
        if (timings) {
          const now = performance.now(); timings['uniform-write'] = (timings['uniform-write'] || 0) + now - uniformStart; uniformStart = now;
        }
        const bindGroup = rebuildBindGroup(drawUniformBuffer);
        if (timings) timings['bind-group'] = (timings['bind-group'] || 0) + performance.now() - uniformStart;
        if (!bindGroup) return;

        const remap = drawState.gpuRemap || gpuRemap;
        const compactCount = drawState.gpuVertexCount || vertexCount;
        const uploadStart = timings ? performance.now() : 0;
        if (timings && uploadPool) {
          timings['upload-write'] ??= 0;
          timings['upload-stage-copy'] ??= 0;
        }
        uploadVertexStream(0, drawState.positions, remap, compactCount, timings, encoder);
        uploadVertexStream(1, drawState.normals, remap, compactCount, timings, encoder);
        const usesStaticUvs = staticUvs && drawState.uvs === staticUvs
          && remap === staticUvRemap && compactCount === staticUvCount;
        if (!usesStaticUvs || !staticUvReady) uploadVertexStream(2, drawState.uvs, remap, compactCount, timings, encoder);
        staticUvReady = !!usesStaticUvs;
        uploadVertexStream(3, drawState.prevPositions || drawState.positions, remap, compactCount, timings, encoder);
        if (timings) timings.upload = (timings.upload || 0) + performance.now() - uploadStart;

        if (!proTargets && shadowPipeline && shadowList.length) {
          for (const shadowEntry of shadowList) {
            uniformData[64] = shadowEntry?.planePoint?.x ?? 0;
            uniformData[65] = shadowEntry?.planePoint?.y ?? 0;
            uniformData[66] = shadowEntry?.planePoint?.z ?? 0;
            uniformData[68] = shadowEntry?.planeNormal?.x ?? 0;
            uniformData[69] = shadowEntry?.planeNormal?.y ?? 1;
            uniformData[70] = shadowEntry?.planeNormal?.z ?? 0;
            uniformData[72] = shadowEntry?.dir?.x ?? 0;
            uniformData[73] = shadowEntry?.dir?.y ?? -1;
            uniformData[74] = shadowEntry?.dir?.z ?? 0;
            uniformData[75] = shadowEntry?.opacity ?? 0;
            const shadowUniformBuffer = nextUniformBuffer();
            device.queue.writeBuffer(shadowUniformBuffer, 0, uniformData);
            const shadowBindGroup = rebuildBindGroup(shadowUniformBuffer);
            if (!shadowBindGroup) continue;
            const shadowPass = encoder.beginRenderPass({
              colorAttachments: [{
                view: textureView,
                loadOp: 'load',
                storeOp: 'store',
              }],
            });
            shadowPass.setPipeline(shadowPipeline);
            shadowPass.setBindGroup(0, shadowBindGroup);
            shadowPass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, 0, 1);
            shadowPass.setScissorRect(viewport.x, viewport.y, viewport.width, viewport.height);
            bindVertexStreams(shadowPass, 1);
            shadowPass.setIndexBuffer(indexBuffer, indexFormat);
            shadowPass.drawIndexed(indexCount);
            shadowPass.end();
          }
        }

        const pass = encoder.beginRenderPass({
          colorAttachments: proTargets ? [
            proTargets.fxColorView,
            proTargets.gbufHit0View,
            proTargets.gbufHit2View,
          ].map(view => ({
            view, loadOp: 'load', storeOp: 'store',
          })) : [
            { view: textureView, loadOp: 'load', storeOp: 'store' },
            { view: focusView, loadOp: 'load', storeOp: 'store' },
          ],
          depthStencilAttachment: {
            view: characterDepthView, depthClearValue: 1,
            depthLoadOp: 'clear', depthStoreOp: 'discard',
          },
        });
        pass.setPipeline(forestGroup?(proTargets?forestProPipeline:forestPipeline):(proTargets ? proPipeline : pipeline));
        pass.setBindGroup(0, bindGroup);
        if(forestGroup)pass.setBindGroup(1,forestGroup);
        pass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, 0, 1);
        pass.setScissorRect(viewport.x, viewport.y, viewport.width, viewport.height);
        bindVertexStreams(pass);
        pass.setIndexBuffer(indexBuffer, indexFormat);
        pass.drawIndexed(indexCount);
        pass.end();
      },
      dispose() {
        fallbackSceneTexture?.destroy();
        fallbackFocusTexture?.destroy();
        fallbackSceneTexture = null;
        fallbackFocusTexture = null;
        sceneTextureView = null;
        focusTextureView = null;
        forestClosed=true;
        forestDummy?.destroy();
        for(const buffer of forestUniformPool)buffer.destroy();
        forestUniformPool.length=0;
        uploadPool?.dispose();
        for (const buffer of uniformPool) buffer.destroy();
        uniformPool.length = 0;
        for (const buffer of vertexBuffers) buffer.destroy();
        vertexBuffers = [];
        if (indexBuffer) indexBuffer.destroy();
        if (colorTexture) colorTexture.destroy();
        if (normalTexture) normalTexture.destroy();
        if (metallicTexture) metallicTexture.destroy();
        if (roughnessTexture) roughnessTexture.destroy();
      },
    };
  }

  window.EngineCharacterPass = { createWebGPUPass };
})();
