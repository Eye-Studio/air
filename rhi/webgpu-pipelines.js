(function () {
  async function assertShaderClean(module) {
    const shaderInfo = await module.getCompilationInfo();
    const shaderErrors = shaderInfo.messages.filter((message) => message.type === 'error');
    if (shaderErrors.length > 0) {
      throw new Error(shaderErrors.map((message) => message.message).join('\n'));
    }
  }

  async function createWebGPURenderPipeline(device, options) {
    const { maxSpheres, sceneFormat, sceneBuffers, sceneTextures, onStage } = options;
    const shader = await (typeof onStage === 'function'
      ? onStage('Ray · compile shader', async () => {
        const module = device.createShaderModule({ code: window.EngineShaders.webgpu.createWGSL(maxSpheres), label: 'ray-main' });
        await assertShaderClean(module);
        return module;
      })
      : (async () => {
        const module = device.createShaderModule({ code: window.EngineShaders.webgpu.createWGSL(maxSpheres), label: 'ray-main' });
        await assertShaderClean(module);
        return module;
      })());
    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 10, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 11, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 12, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 13, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 14, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 15, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 16, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 17, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      ],
    });
    device.pushErrorScope('validation');
    const pipeline = await (typeof onStage === 'function'
      ? onStage('Ray · create pipeline', () => device.createRenderPipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] }),
        vertex: { module: shader, entryPoint: 'vsMain' },
        fragment: {
          module: shader,
          entryPoint: 'fsMain',
          targets: [
            {
              format: sceneFormat,
              blend: {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            },
            { format: 'rgba16float' },
          ],
        },
        primitive: { topology: 'triangle-list' },
      }))
      : device.createRenderPipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] }),
        vertex: { module: shader, entryPoint: 'vsMain' },
        fragment: {
          module: shader,
          entryPoint: 'fsMain',
          targets: [
            {
              format: sceneFormat,
              blend: {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            },
            { format: 'rgba16float' },
          ],
        },
        primitive: { topology: 'triangle-list' },
      }));
    const pipelineError = await device.popErrorScope();
    if (pipelineError) throw new Error(pipelineError.message);

    function createSceneBindGroup(buffer) {
      return device.createBindGroup({
        layout: bindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: { buffer: sceneBuffers.sphereBuffer } },
          { binding: 2, resource: sceneTextures.sampler },
          { binding: 3, resource: sceneTextures.groundTextureView },
          { binding: 4, resource: sceneTextures.nightTextureView },
          { binding: 5, resource: sceneTextures.terrainTextureView },
          { binding: 6, resource: { buffer: sceneBuffers.boxBuffer } },
          { binding: 7, resource: { buffer: sceneBuffers.characterBuffer } },
          { binding: 8, resource: sceneTextures.characterColorView },
          { binding: 9, resource: sceneTextures.characterNormalView },
          { binding: 10, resource: sceneTextures.characterMetallicView },
          { binding: 11, resource: sceneTextures.characterRoughnessView },
          { binding: 12, resource: { buffer: sceneBuffers.lineLightBuffer } },
          { binding: 13, resource: sceneTextures.labFloorView },
          { binding: 14, resource: sceneTextures.labWallView },
          { binding: 15, resource: sceneTextures.labCeilingView },
          { binding: 16, resource: { buffer: sceneBuffers.terrainBuffer } },
          { binding: 17, resource: { buffer: sceneBuffers.waterBuffer } },
        ],
      });
    }

    return { pipeline, createSceneBindGroup };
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
    return {
      postBindGroupLayout,
      postPipeline,
      tileBindGroupLayout,
      tileMaxPipeline,
      tileNeighborPipeline,
      blitBindGroupLayout,
      blitPipeline,
      blitSampler,
    };
  }

  window.EngineWebGPUPipelines = {
    createWebGPURenderPipeline,
    createWebGPUPostPipelines,
  };
})();
