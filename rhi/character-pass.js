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

  async function createWebGPUPass(device, format, { gpuGeometryPass = null } = {}) {
    const uniformSize = 512;
    const uniformData = new Float32Array(uniformSize / 4);
    // Distinct uniform buffers per encoded draw — queue.writeBuffer is not a snapshot.
    const uniformPool = [];
    let frameUniformIndex = 0;
    const VERTEX_STRIDE_FLOATS = 12; // pos3 + nrm3 + uv2 + prevPos3 + pad1
    const VERTEX_STRIDE_BYTES = VERTEX_STRIDE_FLOATS * 4;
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
    let shadowPipeline = null;
    const vertexPool = [];
    const frameVertexSnapshots = new Map();
    let frameVertexIndex = 0;
    let vertexBufferSize = 0;
    let indexBuffer = null;
    let indexCount = 0;
    let indexFormat = 'uint16';
    let vertexCount = 0;
    let sourceVertexCount = 0;
    let gpuRemap = null;
    let geometryMetadata = null;
    let vertexScratch = new Float32Array(0);
    let ready = false;
    let colorTexture = null;
    let normalTexture = null;
    let metallicTexture = null;
    let roughnessTexture = null;
    let sceneTextureView = null;
    let focusTextureView = null;
    let externalColorView = null;
    let externalNormalView = null;
    let externalMetallicView = null;
    let externalRoughnessView = null;
    async function ensurePipeline() {
      if (!pipeline) {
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
            buffers: [{
              arrayStride: VERTEX_STRIDE_BYTES,
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x3' },
                { shaderLocation: 1, offset: 12, format: 'float32x3' },
                { shaderLocation: 2, offset: 24, format: 'float32x2' },
                { shaderLocation: 3, offset: 32, format: 'float32x3' },
              ],
            }],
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
        pipeline = await device.createRenderPipelineAsync(descriptor);
        proPipeline = await device.createRenderPipelineAsync({
          ...descriptor,
          label: 'character-pro-hdr',
          fragment: { module, entryPoint: 'fsPro', targets: [
            { format: 'rgba16float' }, { format: 'rgba32float' }, { format: 'rgba16float' },
          ] },
        });
      }
      if (!shadowPipeline) {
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
            buffers: [{
              arrayStride: VERTEX_STRIDE_BYTES,
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x3' },
              ],
            }],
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

    function interleaveFrame(positions, normals, uvs, prevPositions, remap, compactCount) {
      const count = remap ? compactCount : sourceVertexCount;
      const length = count * VERTEX_STRIDE_FLOATS;
      if (vertexScratch.length !== length) vertexScratch = new Float32Array(length);
      const data = vertexScratch;
      for (let i = 0; i < count; i++) {
        const src = remap ? remap[i] : i;
        const o = i * VERTEX_STRIDE_FLOATS;
        const p = src * 3;
        const u = src * 2;
        data[o] = positions[p];
        data[o + 1] = positions[p + 1];
        data[o + 2] = positions[p + 2];
        data[o + 3] = normals[p];
        data[o + 4] = normals[p + 1];
        data[o + 5] = normals[p + 2];
        data[o + 6] = uvs[u];
        data[o + 7] = uvs[u + 1];
        const prev = prevPositions || positions;
        data[o + 8] = prev[p];
        data[o + 9] = prev[p + 1];
        data[o + 10] = prev[p + 2];
      }
      return data;
    }

    function snapshotVertices(state) {
      const token = state.vertexUploadToken;
      const remap = state.gpuRemap || gpuRemap;
      const count = state.gpuVertexCount || vertexCount;
      const reusable = (typeof token === 'object' && token !== null) || typeof token === 'symbol';
      const old = reusable ? frameVertexSnapshots.get(token) : null;
      if (old && old.positions === state.positions && old.normals === state.normals
        && old.uvs === state.uvs && old.prevPositions === state.prevPositions
        && old.remap === remap && old.count === count) return old.buffer;
      // Queue writes precede submission, so distinct poses need distinct buffers.
      if (frameVertexIndex === vertexPool.length) {
        vertexPool.push(device.createBuffer({
          size: vertexBufferSize,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        }));
      }
      const buffer = vertexPool[frameVertexIndex++];
      device.queue.writeBuffer(buffer, 0, interleaveFrame(
        state.positions, state.normals, state.uvs, state.prevPositions, remap, count,
      ));
      if (reusable) frameVertexSnapshots.set(token, {
        buffer, positions: state.positions, normals: state.normals, uvs: state.uvs,
        prevPositions: state.prevPositions, remap, count,
      });
      return buffer;
    }

    return {
      beginFrame() {
        frameUniformIndex = 0;
        frameVertexIndex = 0;
        frameVertexSnapshots.clear();
      },
      setTextureViews(views) {
        if (!views) return;
        externalColorView = views.color || null;
        externalNormalView = views.normal || null;
        externalMetallicView = views.metallic || null;
        externalRoughnessView = views.roughness || null;
      },
      async uploadMesh(mesh) {
        await ensurePipeline();
        gpuRemap = mesh.gpuRemap || null;
        geometryMetadata = mesh.gpuGeometryMetadata || null;
        sourceVertexCount = mesh.sourceVertexCount || mesh.vertexCount;
        vertexCount = mesh.vertexCount;
        for (const buffer of vertexPool) buffer.destroy();
        vertexPool.length = 0;
        frameVertexIndex = 0;
        frameVertexSnapshots.clear();
        if (indexBuffer) indexBuffer.destroy();
        if (!externalColorView) {
          if (colorTexture) colorTexture.destroy();
          if (normalTexture) normalTexture.destroy();
          if (metallicTexture) metallicTexture.destroy();
          if (roughnessTexture) roughnessTexture.destroy();
        }
        vertexBufferSize = Math.max(1, (gpuRemap ? vertexCount : sourceVertexCount)) * VERTEX_STRIDE_BYTES;
        indexBuffer = device.createBuffer({
          size: mesh.indices.byteLength,
          usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(indexBuffer, 0, mesh.indices);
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
          const dummyScene = device.createTexture({
            size: [1, 1],
            format: 'rgba16float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          sceneTextureView = dummyScene.createView();
        }
        if (!focusTextureView) {
          const dummyFocus = device.createTexture({
            size: [1, 1],
            format: 'rgba16float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
          });
          focusTextureView = dummyFocus.createView();
        }
        ready = true;
      },
      setSceneReflectionView(view) {
        sceneTextureView = view;
      },
      setSceneDepthView(view) {
        focusTextureView = view;
      },
      draw(encoder, textureView, focusView, drawState, viewport, lighting, shadow, proTargets = null, characterDepthView = proTargets?.characterDepthView) {
        if (!ready || !indexCount || !pipeline || !lighting) return;
        if (!characterDepthView) throw new Error('Character surface requires its own depth attachment');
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
        uniformData[114] = (drawState.gpuGeometry ? drawState.gpuGeometry.motionValid : drawState.motionValid) ? 1 : 0;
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
        device.queue.writeBuffer(drawUniformBuffer, 0, uniformData);
        const bindGroup = rebuildBindGroup(drawUniformBuffer);
        if (!bindGroup) return;

        // GPU publication is validated by its owner, not by an arbitrary buffer.
        // Model copies follow host writes and precede every consumer draw.
        const prepareGpuRaster = uniformBuffer => {
          if (!gpuGeometryPass) throw new Error('GPU geometry requires its owning raster adapter');
          return gpuGeometryPass.prepareRaster(encoder, drawState.gpuGeometry, uniformBuffer, {
            metadata: geometryMetadata, vertexCount, sourceVertexCount, indexCount,
          });
        };
        const gpuRaster = drawState.gpuGeometry ? prepareGpuRaster(drawUniformBuffer) : null;
        const drawVertexBuffer = gpuRaster?.rasterBuffer || snapshotVertices(drawState);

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
            if (gpuRaster) prepareGpuRaster(shadowUniformBuffer);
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
            shadowPass.setVertexBuffer(0, drawVertexBuffer);
            shadowPass.setIndexBuffer(indexBuffer, indexFormat);
            if (gpuRaster) shadowPass.drawIndexedIndirect(gpuRaster.indirectBuffer, 0);
            else shadowPass.drawIndexed(indexCount);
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
        pass.setPipeline(proTargets ? proPipeline : pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, 0, 1);
        pass.setScissorRect(viewport.x, viewport.y, viewport.width, viewport.height);
        pass.setVertexBuffer(0, drawVertexBuffer);
        pass.setIndexBuffer(indexBuffer, indexFormat);
        if (gpuRaster) pass.drawIndexedIndirect(gpuRaster.indirectBuffer, 0);
        else pass.drawIndexed(indexCount);
        pass.end();
      },
      dispose() {
        for (const buffer of uniformPool) buffer.destroy();
        uniformPool.length = 0;
        for (const buffer of vertexPool) buffer.destroy();
        vertexPool.length = 0;
        frameVertexSnapshots.clear();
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
