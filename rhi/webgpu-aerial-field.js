(function () {
  function create({ device }) {
    let texture = null, fieldView = null, width = 0, height = 0, disposed = false;
    let identity = null, producerGroup = null;
    const resolveGroups = new Map();

    function destroyTexture() {
      texture?.destroy(); texture = fieldView = null;
      identity = producerGroup = null; resolveGroups.clear();
    }
    function encode({ encoder, runtime, sceneBindGroup, views, input, targetWidth, targetHeight,
      viewWidth, viewHeight, viewOffsetX = 0, preparedField }) {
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
      if (preparedField !== undefined && (!preparedField || !preparedField.view
          || preparedField.encoder !== encoder || preparedField.sceneBindGroup !== sceneBindGroup
          || preparedField.hit0 !== views.gbufHit0View || preparedField.hit2 !== views.gbufHit2View
          || preparedField.sourceProducer !== runtime.producer || preparedField.sourceResolve !== runtime.resolve
          || preparedField.targetWidth !== targetWidth || preparedField.targetHeight !== targetHeight
          || preparedField.viewWidth !== viewWidth || preparedField.viewHeight !== viewHeight
          || preparedField.viewOffsetX !== viewOffsetX || preparedField.format !== 'rgba32float'))
        throw Error('Prepared aerial field frame/source/view mismatch');
      if (!preparedField && (targetWidth !== width || targetHeight !== height || !texture)) {
        destroyTexture(); width = targetWidth; height = targetHeight;
        const candidate = device.createTexture({ label: 'aerial-field-transfer',
          size: [Math.ceil(width / 2), Math.ceil(height / 2)], format: 'rgba32float',
          usage: GPUTextureUsage.STORAGE_BINDING });
        try { fieldView = candidate.createView(); texture = candidate; }
        catch (error) { candidate.destroy(); throw error; }
      }
      const selectedField = preparedField?.view ?? fieldView;
      const nextIdentity = [...keys.map(key => views[key]), runtime.producerLayout, runtime.resolveLayout, selectedField];
      if (!identity || identity.some((value, index) => value !== nextIdentity[index])) {
        producerGroup = null; resolveGroups.clear(); identity = nextIdentity;
      }
      if (!preparedField) producerGroup ||= device.createBindGroup({ layout: runtime.producerLayout, entries: [
        { binding: 0, resource: views.gbufHit0View }, { binding: 2, resource: views.gbufHit2View },
        { binding: 10, resource: fieldView },
      ] });
      let resolveEntry = resolveGroups.get(input);
      if (!resolveEntry || resolveEntry.source !== views[source]) {
        const group = device.createBindGroup({ layout: runtime.resolveLayout, entries: [
          ...[0, 1, 2, 3].map(binding => ({ binding, resource: views[`gbufHit${binding}View`] })),
          { binding: 5, resource: views.fxColorView }, { binding: 9, resource: views[source] },
          { binding: 10, resource: selectedField },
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
      if (!preparedField) dispatch('aerial-field-produce', runtime.producer, producerGroup, Math.ceil(viewWidth / 16), Math.ceil(viewHeight / 16));
      dispatch('aerial-field-resolve', runtime.resolve, resolveEntry.group, Math.ceil(viewWidth / 8), Math.ceil(viewHeight / 8));
    }
    function dispose() { if (disposed) return; disposed = true; destroyTexture(); }
    return { encode, dispose };
  }
  window.EngineWebGPUAerialField = { create };
})();
