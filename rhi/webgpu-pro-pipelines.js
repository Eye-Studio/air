(function () {
  const {
    buildRayPassWGSL,
    PRO_RENDER_BOOT_ORDER,
    PRO_RENDER_DEFERRED_PASSES,
  } = window.EngineRayPassManifest;

  const GBUF_FORMAT = 'rgba16float';
  const COMPUTE = GPUShaderStage.COMPUTE;
  const ST = (access, format) => ({ access, format, viewDimension: '2d' });

  const PASS_LAYOUT_KEY = {
    primary: 'primary',
    shade: 'shade',
    effects: 'effects',
    effectsFast: 'effects',
    finishFast: 'finish',
    finishDof: 'finish',
  };

  const PRO_BUFFER_LAYOUT_ENTRIES = {
    primary: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    shade: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 4, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    effects: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 4, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 5, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    finish: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 5, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 6, visibility: COMPUTE, storageTexture: ST('write-only', 'rgba8unorm') },
      { binding: 7, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
  };

  const PRO_BUFFER_BINDINGS = {
    primary: [0, 1, 2, 3],
    shade: [0, 1, 2, 3, 4],
    effects: [0, 1, 2, 3, 4, 5],
    finish: [0, 1, 2, 3, 5, 6, 7],
  };

  const PRO_BUFFER_VIEW_KEYS = [
    'gbufHit0View',
    'gbufHit1View',
    'gbufHit2View',
    'gbufHit3View',
    'litColorView',
    'fxColorView',
    'sceneOutView',
    'focusOutView',
  ];

  async function assertShaderClean(module) {
    const shaderInfo = await module.getCompilationInfo();
    const shaderErrors = shaderInfo.messages.filter((message) => message.type === 'error');
    if (shaderErrors.length > 0) {
      throw new Error(shaderErrors.map((message) => message.message).join('\n'));
    }
  }

  function sceneBindGroupLayoutEntries(stage) {
    return [
      { binding: 0, visibility: stage, buffer: { type: 'uniform' } },
      { binding: 1, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: stage, sampler: {} },
      { binding: 3, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 4, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 5, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 6, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 8, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 9, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 10, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 11, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 12, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 13, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 14, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 15, visibility: stage, texture: { sampleType: 'float' } },
    ];
  }

  async function createWebGPUProRenderPipelines(device, options) {
    const { maxSpheres, sceneBuffers, sceneTextures, onStage } = options;
    const ray = window.EngineShaderChunks.webgpuRay;
    const computeStage = GPUShaderStage.COMPUTE;

    const sceneBindGroupLayout = device.createBindGroupLayout({
      entries: sceneBindGroupLayoutEntries(computeStage),
    });

    const proBufferLayouts = {};
    const pipelineLayouts = {};
    for (const layoutKey of ['primary', 'shade', 'effects', 'finish']) {
      proBufferLayouts[layoutKey] = device.createBindGroupLayout({
        entries: PRO_BUFFER_LAYOUT_ENTRIES[layoutKey],
      });
    }

    const pipelines = {};
    const compilePromises = {};

    const reportStage = (label, work) => {
      if (typeof onStage !== 'function') {
        const result = work();
        return result && typeof result.then === 'function' ? result : Promise.resolve(result);
      }
      return onStage(label, work);
    };

    function layoutForPass(passId) {
      return proBufferLayouts[PASS_LAYOUT_KEY[passId]];
    }

    function ensurePipelineLayout(passId) {
      if (!pipelineLayouts[passId]) {
        pipelineLayouts[passId] = device.createPipelineLayout({
          bindGroupLayouts: [sceneBindGroupLayout, layoutForPass(passId)],
        });
      }
      return pipelineLayouts[passId];
    }

    async function compilePass(passId, options = {}) {
      const { quiet = false } = options;
      if (pipelines[passId]) return pipelines[passId];
      if (compilePromises[passId]) return compilePromises[passId];

      const report = (label, work) => {
        if (quiet) {
          const result = work();
          return result && typeof result.then === 'function' ? result : Promise.resolve(result);
        }
        return reportStage(label, work);
      };

      compilePromises[passId] = (async () => {
        const code = buildRayPassWGSL(ray, passId, { maxSpheres });
        const module = await report(`Pro Render · ${passId} shader`, async () => {
          const shaderModule = device.createShaderModule({ code, label: `pro-${passId}` });
          await assertShaderClean(shaderModule);
          return shaderModule;
        });
        const entryPoint = window.EngineRayPassManifest.PASSES[passId].entryPoints.compute;
        const descriptor = {
          label: `pro-${passId}-pipeline`,
          layout: ensurePipelineLayout(passId),
          compute: { module, entryPoint },
        };
        const pipeline = await report(`Pro Render · ${passId} pipeline`, () => (device.createComputePipelineAsync
          ? device.createComputePipelineAsync(descriptor)
          : Promise.resolve(device.createComputePipeline(descriptor))));
        pipelines[passId] = pipeline;
        return pipeline;
      })();

      return compilePromises[passId];
    }

    await reportStage('Pro Render · boot passes (parallel)', () => Promise.all(
      PRO_RENDER_BOOT_ORDER.map((passId) => compilePass(passId, { quiet: true })),
    ));

    function createSceneBindGroup(buffer) {
      return device.createBindGroup({
        layout: sceneBindGroupLayout,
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

    function createProBufferBindGroups(proViews) {
      const groups = {};
      const passIds = [...PRO_RENDER_BOOT_ORDER, ...PRO_RENDER_DEFERRED_PASSES];
      for (const passId of passIds) {
        const layoutKey = PASS_LAYOUT_KEY[passId];
        const bindings = PRO_BUFFER_BINDINGS[layoutKey];
        groups[passId] = device.createBindGroup({
          layout: proBufferLayouts[layoutKey],
          entries: bindings.map((binding) => ({
            binding,
            resource: proViews[PRO_BUFFER_VIEW_KEYS[binding]],
          })),
        });
      }
      return groups;
    }

    function getDispatchOrder(options = {}) {
      const effectsPassId = options.effectsPassId || 'effectsFast';
      const finishPassId = options.finishPassId || 'finishFast';
      return ['primary', 'shade', effectsPassId, finishPassId];
    }

    return {
      pipelines,
      bootPassOrder: PRO_RENDER_BOOT_ORDER.slice(),
      getDispatchOrder,
      compilePass,
      ensureEffects() {
        return compilePass('effects');
      },
      hasEffects() {
        return Boolean(pipelines.effects);
      },
      ensureFinishDof() {
        return compilePass('finishDof');
      },
      hasFinishDof() {
        return Boolean(pipelines.finishDof);
      },
      createSceneBindGroup,
      createProBufferBindGroups,
    };
  }

  window.EngineWebGPUProPipelines = { createWebGPUProRenderPipelines };
})();
