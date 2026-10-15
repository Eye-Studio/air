(function () {
  async function assertShaderClean(module) {
    const shaderInfo = await module.getCompilationInfo();
    const shaderErrors = shaderInfo.messages.filter((message) => message.type === 'error');
    if (shaderErrors.length > 0) {
      throw new Error(shaderErrors.map((message) => message.message).join('\n'));
    }
  }

  async function createWebGPUPostPipelines(device, { sceneFormat, canvasFormat, onStage }) {
    const postModule = await (typeof onStage === 'function'
      ? onStage('Post · compile shader', async () => {
        const module = device.createShaderModule({ code: window.EngineShaders.webgpu.createPostWGSL('rgba16float'), label: 'post-main' });
        await assertShaderClean(module);
        return module;
      })
      : (async () => {
        const module = device.createShaderModule({ code: window.EngineShaders.webgpu.createPostWGSL('rgba16float'), label: 'post-main' });
        await assertShaderClean(module);
        return module;
      })());
    const postBindGroupLayout = device.createBindGroupLayout({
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
    });
    const postDescriptor = {
      layout: device.createPipelineLayout({ bindGroupLayouts: [postBindGroupLayout] }),
      compute: { module: postModule, entryPoint: 'postMain' },
    };
    const postPipeline = await (typeof onStage === 'function'
      ? onStage('Post · create pipeline', () => (device.createComputePipelineAsync
        ? device.createComputePipelineAsync(postDescriptor)
        : Promise.resolve(device.createComputePipeline(postDescriptor))))
      : (device.createComputePipelineAsync
        ? device.createComputePipelineAsync(postDescriptor)
        : Promise.resolve(device.createComputePipeline(postDescriptor))));

    const tileModule = await (typeof onStage === 'function'
      ? onStage('Post · compile tile shader', async () => {
        const module = device.createShaderModule({
          code: window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL(),
          label: 'post-tiles',
        });
        await assertShaderClean(module);
        return module;
      })
      : (async () => {
        const module = device.createShaderModule({
          code: window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL(),
          label: 'post-tiles',
        });
        await assertShaderClean(module);
        return module;
      })());
    const tileBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float' } },
      ],
    });
    const tileLayout = device.createPipelineLayout({ bindGroupLayouts: [tileBindGroupLayout] });
    const tileMaxPipeline = await (typeof onStage === 'function'
      ? onStage('Post · tile-max pipeline', () => (device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } }))))
      : (device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileMaxMain' } }))));
    const tileNeighborPipeline = await (typeof onStage === 'function'
      ? onStage('Post · tile-neighbor pipeline', () => (device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } }))))
      : (device.createComputePipelineAsync
        ? device.createComputePipelineAsync({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } })
        : Promise.resolve(device.createComputePipeline({ layout: tileLayout, compute: { module: tileModule, entryPoint: 'tileNeighborMaxMain' } }))));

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
      stopUpscaleCompilation() { upscaleStopped = true; return upscalePromise; },
      blitSampler,
    };
  }

  window.EngineWebGPUPipelines = {
    createWebGPUPostPipelines,
  };
})();
