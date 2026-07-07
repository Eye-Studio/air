(function () {
  async function assertShaderClean(module) {
    const shaderInfo = await module.getCompilationInfo();
    const shaderErrors = shaderInfo.messages.filter((message) => message.type === 'error');
    if (shaderErrors.length > 0) {
      throw new Error(shaderErrors.map((message) => message.message).join('\n'));
    }
  }

  async function createWebGPURenderPipeline(device, options) {
    const { maxSpheres, sceneFormat, sceneBuffers, sceneTextures, onStage: stage } = options;
    const runProcess = stage.runProcess || ((name, phases) => Promise.all(phases.map((p) => stage(p.label, p.work))));

    let shaderCode;
    let shader;
    let bindGroupLayout;
    let pipeline;

    await runProcess('Ray shader compile', [
      {
        label: 'assemble WGSL source',
        work: () => {
          shaderCode = window.EngineShaders.webgpu.createWGSL(maxSpheres);
        },
      },
      {
        label: 'createShaderModule',
        work: () => {
          shader = device.createShaderModule({ code: shaderCode, label: 'ray-main' });
        },
      },
      {
        label: 'getCompilationInfo',
        work: () => assertShaderClean(shader),
      },
      {
        label: 'createBindGroupLayout',
        work: () => {
          bindGroupLayout = device.createBindGroupLayout({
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
            ],
          });
        },
      },
      {
        label: 'createRenderPipelineAsync',
        work: async () => {
          device.pushErrorScope('validation');
          pipeline = await device.createRenderPipelineAsync({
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
          });
          const pipelineError = await device.popErrorScope();
          if (pipelineError) throw new Error(pipelineError.message);
        },
      },
    ]);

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
        ],
      });
    }

    return { pipeline, createSceneBindGroup };
  }

  async function createWebGPUPostPipelines(device, { sceneFormat, canvasFormat, onStage: stage }) {
    const runProcess = stage.runProcess || ((name, phases) => Promise.all(phases.map((p) => stage(p.label, p.work))));

    let postCode;
    let postModule;
    let postBindGroupLayout;
    let postPipeline;
    let blitCode;
    let blitModule;
    let blitBindGroupLayout;
    let blitPipeline;

    await runProcess('Post shader compile', [
      {
        label: 'assemble WGSL source',
        work: () => {
          postCode = window.EngineShaders.webgpu.createPostWGSL(sceneFormat);
        },
      },
      {
        label: 'createShaderModule',
        work: () => {
          postModule = device.createShaderModule({ code: postCode, label: 'post-main' });
        },
      },
      {
        label: 'getCompilationInfo',
        work: () => assertShaderClean(postModule),
      },
      {
        label: 'createBindGroupLayout',
        work: () => {
          postBindGroupLayout = device.createBindGroupLayout({
            entries: [
              { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
              { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: sceneFormat } },
              { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
              { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
              { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
              { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
            ],
          });
        },
      },
      {
        label: 'createComputePipelineAsync',
        work: async () => {
          const postDescriptor = {
            layout: device.createPipelineLayout({ bindGroupLayouts: [postBindGroupLayout] }),
            compute: { module: postModule, entryPoint: 'postMain' },
          };
          if (device.createComputePipelineAsync) {
            postPipeline = await device.createComputePipelineAsync(postDescriptor);
          } else {
            postPipeline = device.createComputePipeline(postDescriptor);
          }
        },
      },
    ]);

    await runProcess('Blit shader compile', [
      {
        label: 'assemble WGSL source',
        work: () => {
          blitCode = window.EngineShaders.webgpu.createBlitWGSL();
        },
      },
      {
        label: 'createShaderModule',
        work: () => {
          blitModule = device.createShaderModule({ code: blitCode, label: 'blit-main' });
        },
      },
      {
        label: 'getCompilationInfo',
        work: () => assertShaderClean(blitModule),
      },
      {
        label: 'createBindGroupLayout',
        work: () => {
          blitBindGroupLayout = device.createBindGroupLayout({
            entries: [
              { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
              { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
            ],
          });
        },
      },
      {
        label: 'createRenderPipelineAsync',
        work: async () => {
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
            },
            primitive: { topology: 'triangle-list' },
          };
          if (device.createRenderPipelineAsync) {
            blitPipeline = await device.createRenderPipelineAsync(blitDescriptor);
          } else {
            blitPipeline = device.createRenderPipeline(blitDescriptor);
          }
        },
      },
    ]);

    const blitSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    return { postBindGroupLayout, postPipeline, blitBindGroupLayout, blitPipeline, blitSampler };
  }

  window.EngineWebGPUPipelines = {
    createWebGPURenderPipeline,
    createWebGPUPostPipelines,
  };
})();
