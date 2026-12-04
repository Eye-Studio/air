(function () {
  function create({ device }) {
    let texture = null, fieldView = null, transmissionTexture = null, transmissionView = null;
    let width = 0, height = 0, disposed = false;
    let identity = null, producerGroup = null;
    const resolveGroups = new Map();

    function destroyTexture() {
      texture?.destroy(); transmissionTexture?.destroy();
      texture = fieldView = transmissionTexture = transmissionView = null;
      identity = producerGroup = null; resolveGroups.clear();
    }
    function ensureTextures(w, h) {
      const size = [Math.ceil(w / 2), Math.ceil(h / 2)];
      const desc = { label: 'aerial-field-transfer', size, format: 'rgba32float',
        usage: GPUTextureUsage.STORAGE_BINDING };
      const alloc = label => {
        const candidate = device.createTexture({ ...desc, label });
        try { return { texture: candidate, view: candidate.createView() }; }
        catch (error) { candidate.destroy(); throw error; }
      };
      let scatter;
      try {
        scatter = alloc('aerial-field-scatter');
        const transmission = alloc('aerial-field-transmission');
        texture = scatter.texture; fieldView = scatter.view;
        transmissionTexture = transmission.texture; transmissionView = transmission.view;
      } catch (error) {
        scatter?.texture?.destroy();
        throw error;
      }
    }
    function encode({ encoder, runtime, sceneBindGroup, views, input, targetWidth, targetHeight,
      viewWidth, viewHeight, viewOffsetX = 0 }) {
      if (disposed) throw Error('Aerial field owner disposed');
      for (const value of [targetWidth, targetHeight, viewWidth, viewHeight]) {
        if (!Number.isSafeInteger(value) || value < 1) throw RangeError('Invalid aerial field dimensions');
      }
      if (!Number.isSafeInteger(viewOffsetX) || viewOffsetX < 0
        || viewOffsetX + viewWidth > targetWidth || viewHeight > targetHeight) throw RangeError('Aerial field view outside target');
      if (!encoder || !sceneBindGroup || !runtime?.producer || !runtime.resolve
        || !runtime.producerLayout || !runtime.resolveLayout) throw TypeError('Aerial field runtime incomplete');
      const source = { litColor: 'litColorView', fxScratch: 'fxScratchView', fxTemp: 'fxTempView' }[input];
      const keys = ['gbufHit0View', 'gbufHit1View', 'gbufHit2View', 'gbufHit3View', 'fxColorView'];
      if (!source || !views?.[source] || keys.some(key => !views[key])) throw TypeError('Aerial field views incomplete');
      if (views[source] === views.fxColorView) throw Error('Aerial field input/output alias');
      if (targetWidth !== width || targetHeight !== height || !texture || !transmissionTexture) {
        destroyTexture(); width = targetWidth; height = targetHeight; ensureTextures(width, height);
      }
      const nextIdentity = [...keys.map(key => views[key]), runtime.producerLayout, runtime.resolveLayout];
      if (!identity || identity.some((value, index) => value !== nextIdentity[index])) {
        producerGroup = null; resolveGroups.clear(); identity = nextIdentity;
      }
      producerGroup ||= device.createBindGroup({ layout: runtime.producerLayout, entries: [
        { binding: 0, resource: views.gbufHit0View }, { binding: 2, resource: views.gbufHit2View },
        { binding: 10, resource: fieldView }, { binding: 11, resource: transmissionView },
      ] });
      let resolveEntry = resolveGroups.get(input);
      if (!resolveEntry || resolveEntry.source !== views[source]) {
        const group = device.createBindGroup({ layout: runtime.resolveLayout, entries: [
          ...[0, 1, 2, 3].map(binding => ({ binding, resource: views[`gbufHit${binding}View`] })),
          { binding: 5, resource: views.fxColorView }, { binding: 9, resource: views[source] },
          { binding: 10, resource: fieldView }, { binding: 11, resource: transmissionView },
        ] });
        resolveEntry = { source: views[source], group }; resolveGroups.set(input, resolveEntry);
      }
      // Each view completes producer -> resolve before sibling views reuse this field.
      const dispatch = (label, pipeline, group, x, y) => {
        const pass = encoder.beginComputePass({ label });
        try {
          pass.setPipeline(pipeline); pass.setBindGroup(0, sceneBindGroup); pass.setBindGroup(1, group);
          pass.dispatchWorkgroups(x, y);
        } finally { pass.end(); }
      };
      dispatch('aerial-field-produce', runtime.producer, producerGroup, Math.ceil(viewWidth / 16), Math.ceil(viewHeight / 16));
      dispatch('aerial-field-resolve', runtime.resolve, resolveEntry.group, Math.ceil(viewWidth / 8), Math.ceil(viewHeight / 8));
    }
    function dispose() { if (disposed) return; disposed = true; destroyTexture(); }
    return { encode, dispose };
  }
  window.EngineWebGPUAerialField = { create };
})();
