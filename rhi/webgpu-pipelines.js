(function () {
  async function assertShaderClean(module) {
    const shaderInfo = await module.getCompilationInfo();
    const shaderErrors = shaderInfo.messages.filter((message) => message.type === 'error');
    if (shaderErrors.length > 0) {
      throw new Error(shaderErrors.map((message) => message.message).join('\n'));
    }
  }

  async function createWebGPUPostPipelines(device, { sceneFormat, canvasFormat, onStage, pipelineCache = null, assertOpen = () => {} }) {
    if (pipelineCache && typeof pipelineCache.getCompute !== 'function') throw TypeError('Post pipeline cache required');
    if (typeof assertOpen !== 'function') throw TypeError('Post lifetime assertion required');
    assertOpen();
    const postCode = window.EngineShaders.webgpu.createPostWGSL('rgba16float');
    const tileCode = window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL();
    async function cachedCompute(code, entryPoint, bindGroup) {
      assertOpen();
      const pipeline = await pipelineCache.getCompute(device, { code, entryPoint, bindGroups: [bindGroup], assertOpen });
      // A different live scene may have kept the immutable shared build alive.
      assertOpen();
      return pipeline;
    }
    const postModule = await (typeof onStage === 'function'
      ? onStage('Post · compile shader', async () => {
        if (pipelineCache) return null;
        const module = device.createShaderModule({ code: postCode, label: 'post-main' });
        await assertShaderClean(module);
        return module;
      })
      : (async () => {
        if (pipelineCache) return null;
        const module = device.createShaderModule({ code: postCode, label: 'post-main' });
        await assertShaderClean(module);
        return module;
      })());
    const postGroupDescriptor = {
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
      ],
    };
    const postBindGroupLayout = device.createBindGroupLayout(postGroupDescriptor);
    const postDescriptor = {
      layout: device.createPipelineLayout({ bindGroupLayouts: [postBindGroupLayout] }),
      compute: { module: postModule, entryPoint: 'postMain' },
    };
    const postPipeline = await (typeof onStage === 'function'
      ? onStage('Post · create pipeline', () => (pipelineCache
        ? cachedCompute(postCode, 'postMain', postGroupDescriptor) : device.createComputePipelineAsync
        ? device.createComputePipelineAsync(postDescriptor)
        : Promise.resolve(device.createComputePipeline(postDescriptor))))
      : (pipelineCache ? cachedCompute(postCode, 'postMain', postGroupDescriptor) : device.createComputePipelineAsync
        ? device.createComputePipelineAsync(postDescriptor)
        : Promise.resolve(device.createComputePipeline(postDescriptor))));

    const tileModule = await (typeof onStage === 'function'
      ? onStage('Post · compile tile shader', async () => {
        if (pipelineCache) return null;
        const module = device.createShaderModule({
          code: tileCode,
          label: 'post-tiles',
        });
        await assertShaderClean(module);
        return module;
      })
      : (async () => {
        if (pipelineCache) return null;
        const module = device.createShaderModule({
          code: tileCode,
          label: 'post-tiles',
        });
        await assertShaderClean(module);
        return module;
      })());
    const tileGroupDescriptor = {
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } },
      ],
    };
    const tileBindGroupLayout = device.createBindGroupLayout(tileGroupDescriptor);
    const tileLayout = device.createPipelineLayout({ bindGroupLayouts: [tileBindGroupLayout] });
    const tileMaxPipeline = await (typeof onStage === 'function'
      ? onStage('Post · tile-max pipeline', () => (pipelineCache
        ? cachedCompute(tileCode, 'tileMaxMain', tileGroupDescriptor) : device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } }))))
      : (pipelineCache ? cachedCompute(tileCode, 'tileMaxMain', tileGroupDescriptor) : device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } }))));
    const tileNeighborPipeline = await (typeof onStage === 'function'
      ? onStage('Post · tile-neighbor pipeline', () => (pipelineCache
        ? cachedCompute(tileCode, 'tileNeighborMaxMain', tileGroupDescriptor) : device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } }))))
      : (pipelineCache ? cachedCompute(tileCode, 'tileNeighborMaxMain', tileGroupDescriptor) : device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } }))));

    assertOpen();
    const blitModule = await (typeof onStage === 'function'
      ? onStage('Blit · compile shader', async () => {
        const module = device.createShaderModule({ code: window.EngineShaders.webgpu.createBlitWGSL(), label: 'blit-main' });
        await assertShaderClean(module);
        return module;
      })
      : (async () => {
        const module = device.createShaderModule({ code: window.EngineShaders.webgpu.createBlitWGSL(), label: 'blit-main' });
        await assertShaderClean(module);
        return module;
      })());
    const blitBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    const blitDescriptor = {
      layout: device.createPipelineLayout({ bindGroupLayouts: [blitBindGroupLayout] }),
      vertex: { module: blitModule, entryPoint: 'vsMain' },
      fragment: {
        module: blitModule,
        entryPoint: 'fsMain',
        targets: [{
          format: canvasFormat,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
        constants: {
          APPLY_DISPLAY_TRANSFER: 1,
          TARGET_IS_SRGB: canvasFormat === 'rgba8unorm-srgb' || canvasFormat === 'bgra8unorm-srgb' ? 1 : 0,
        },
      },
      primitive: { topology: 'triangle-list' },
    };
    const blitPipeline = await (typeof onStage === 'function'
      ? onStage('Blit · create pipeline', () => (device.createRenderPipelineAsync
        ? device.createRenderPipelineAsync(blitDescriptor)
        : Promise.resolve(device.createRenderPipeline(blitDescriptor))))
      : (device.createRenderPipelineAsync
        ? device.createRenderPipelineAsync(blitDescriptor)
        : Promise.resolve(device.createRenderPipeline(blitDescriptor))));
    assertOpen();
    const blitSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    let upscalePipeline = null;
    let upscalePromise = null;
    let upscaleStopped = false;
    function requestUpscalePipeline() {
      if (upscaleStopped) return null;
      if (!upscalePromise) {
        const build = async () => {
          const module = device.createShaderModule({
            code: window.EngineShaders.webgpu.createBlitWGSL({ upscale: true }),
            label: 'spatial-upscale',
          });
          await assertShaderClean(module);
          if (upscaleStopped) return;
          const descriptor = {
            ...blitDescriptor,
            vertex: { ...blitDescriptor.vertex, module },
            fragment: { ...blitDescriptor.fragment, module },
          };
          const pipeline = await (device.createRenderPipelineAsync
            ? device.createRenderPipelineAsync(descriptor)
            : device.createRenderPipeline(descriptor));
          if (!upscaleStopped) upscalePipeline = pipeline;
        };
        upscalePromise = (typeof onStage === 'function'
          ? onStage('Upscale · spatial reconstruction', build) : build())
          .catch((error) => { console.error('Spatial upscale unavailable; using linear presentation', error); });
      }
      return upscalePipeline;
    }
    return {
      postBindGroupLayout,
      postPipeline,
      tileBindGroupLayout,
      tileMaxPipeline,
      tileNeighborPipeline,
      blitBindGroupLayout,
      blitPipeline,
      requestUpscalePipeline,
      async prepareUpscalePipeline() {
        requestUpscalePipeline();
        await upscalePromise;
        assertOpen();
        return upscalePipeline !== null && !upscaleStopped;
      },
      stopUpscaleCompilation() { upscaleStopped = true; return upscalePromise; },
      blitSampler,
    };
  }

  window.EngineWebGPUPipelines = {
    createWebGPUPostPipelines,
  };
})();
