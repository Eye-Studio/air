(function () {
  function stageProfilingRequested(label) {
    try {
      const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
      return params.get('framePerf') === '1' && params.get('gpuPassPerf') === '1'
        && params.get('gpuStagePerf') === label;
    } catch { return false; }
  }

  function preferredTileEdgeRequested(recordStride) {
    // Keep the larger working set within 32 MiB. Glass/water/glossy records
    // retain 128; measured compact Direct/Specular benefit from fewer tiles.
    const defaultEdge = recordStride <= 512 ? 256 : 128;
    try {
      const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
      if (params.get('framePerf') !== '1') return defaultEdge;
      const requested = params.get('transportTileSize');
      if (requested === '128') return 128;
      if (requested === '256') return 256;
      return defaultEdge;
    } catch { return defaultEdge; }
  }

  function createWebGPUTransport({ device, layouts, recordStride, targetWidth, targetHeight, stages, label,
    preferredTileEdge = preferredTileEdgeRequested(recordStride),optionalStageIds=[],resolveDispatchMask,resolveDispatchDepths,
    auxiliaryStorage, resolveSceneBindGroup }) {
    if(resolveDispatchMask!==undefined&&typeof resolveDispatchMask!=='function')throw TypeError('Transport dispatch mask resolver');
    if(resolveDispatchDepths!==undefined&&typeof resolveDispatchDepths!=='function')throw TypeError('Transport dispatch depth resolver');
    if(resolveSceneBindGroup!==undefined&&typeof resolveSceneBindGroup!=='function')throw TypeError('Transport scene group resolver');
    const maxDepth = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
    if (!Array.isArray(stages) || !stages.length) throw new Error('Transport stages required');
    const schedule = stages.map(stage => {
      const depth = stage.workgroupsZ ?? 1;
      if (!Number.isSafeInteger(depth) || depth < 1 || depth > maxDepth) {
        throw new Error(`Invalid ${label} stage dispatch depth`);
      }
      return Object.freeze({ id: stage.id, readonly: stage.readonly, depth });
    });
    if(!Array.isArray(optionalStageIds))throw TypeError('Transport optional stages');
    const optionalIds=new Set();
    for(const id of optionalStageIds){
      if(typeof id!=='string'||optionalIds.has(id)||!schedule.some(stage=>stage.id===id))throw TypeError('Unique known optional stages required');
      optionalIds.add(id);
    }
    const api = window.EngineGlassTransportPlan;
    const base = api.selectTilePlan({ viewWidth: targetWidth, viewHeight: targetHeight, recordStride, limits: device.limits, preferredTileEdge });
    const auxiliaryKeys = new Map();
    let auxiliaryBytes = 0;
    let auxiliaryBinding;
    if (auxiliaryStorage !== undefined) {
      const { binding, bytesPerRecord, stageLayoutKeys } = auxiliaryStorage || {};
      if (!Number.isSafeInteger(binding) || binding < 2 || !Number.isSafeInteger(bytesPerRecord)
        || bytesPerRecord < 4 || bytesPerRecord % 4 || !stageLayoutKeys
        || typeof stageLayoutKeys !== 'object' || Array.isArray(stageLayoutKeys)
        || !Object.keys(stageLayoutKeys).length) throw TypeError('Invalid transport auxiliary storage');
      for (const [id, key] of Object.entries(stageLayoutKeys)) {
        if (!schedule.some(stage => stage.id === id) || typeof key !== 'string'
          || key === 'write' || key === 'read' || !Object.hasOwn(layouts, key))
          throw TypeError('Invalid transport auxiliary stage layout');
        auxiliaryKeys.set(id, key);
      }
      auxiliaryBytes = base.scratchBytes / recordStride * bytesPerRecord;
      auxiliaryBinding = binding;
      const limit = Math.min(device.limits?.maxStorageBufferBindingSize ?? 134217728,
        device.limits?.maxBufferSize ?? 268435456);
      if (!Number.isSafeInteger(auxiliaryBytes) || auxiliaryBytes < 4 || auxiliaryBytes > limit)
        throw RangeError('Transport auxiliary storage exceeds device limits');
    }
    const scratch = device.createBuffer({ label: `${label}-tile-scratch`, size: base.scratchBytes, usage: GPUBufferUsage.STORAGE });
    let auxiliary;
    try {
      if (auxiliaryBytes) auxiliary = device.createBuffer({ label: `${label}-query-flags`, size: auxiliaryBytes, usage: GPUBufferUsage.STORAGE });
    } catch (error) { scratch.destroy(); throw error; }
    const snapshots = new Map();
    const retired = [];
    const profileStages = stageProfilingRequested(label);
    let disposed = false;
    function snapshot(slot, width, height) {
      const previous = snapshots.get(slot);
      if (previous?.plan.width === width && previous.plan.height === height) return previous;
      const plan = api.createPlan({ viewWidth: width, viewHeight: height, targetWidth, targetHeight, recordStride,
        limits: device.limits, tileWidth: base.tiles[0].width, tileHeight: base.tiles[0].height });
      if (plan.scratchBytes > base.scratchBytes) throw new Error(`${label} view exceeds scratch capacity`);
      const parameters = device.createBuffer({ label: `${label}-tile-parameters`, size: plan.parameterBytes, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
      new Uint8Array(parameters.getMappedRange()).set(api.packParameters(plan));
      parameters.unmap();
      const groups = {};
      try {
        for (const key of new Set(['write', 'read', ...auxiliaryKeys.values()])) groups[key] = device.createBindGroup({ layout: layouts[key], entries: [
          { binding: 0, resource: { buffer: scratch } },
          { binding: 1, resource: { buffer: parameters, size: 16 } },
          ...(key === 'write' || key === 'read' ? [] : [{ binding: auxiliaryBinding, resource: { buffer: auxiliary } }]),
        ] });
      } catch (error) { parameters.destroy(); throw error; }
      const next = { plan, parameters, groups };
      snapshots.set(slot, next);
      // Retain old descriptors until the currently encoded frame has been submitted.
      if (previous) retired.push(previous.parameters);
      return next;
    }
    return {
      beginFrame() {
        if (disposed) throw new Error(`${label} resources disposed`);
        for (const buffer of retired.splice(0)) buffer.destroy();
      },
      encode(encoder, pipelines, scene, effects, width, height, slot, options = {}) {
        if (disposed) throw new Error(`${label} resources disposed`);
        if (!Number.isSafeInteger(slot) || slot < 0) throw new Error(`Invalid ${label} view slot`);
        let mask=null;
        if(resolveDispatchMask){
          const proposed=resolveDispatchMask(options.dispatchDemand);
          if(!Array.isArray(proposed)||proposed.length!==schedule.length)throw TypeError('Complete transport dispatch mask required');
          mask=Array.from({length:schedule.length},(_,index)=>{
            if(!Object.prototype.hasOwnProperty.call(proposed,index)||typeof proposed[index]!=='boolean'
              ||!proposed[index]&&!optionalIds.has(schedule[index].id))throw TypeError('Only optional stages may be masked');
            return proposed[index];
          });
        }
        let dispatchDepths=null;
        if(resolveDispatchDepths){
          const proposed=resolveDispatchDepths(options.dispatchDemand);
          if(!Array.isArray(proposed)||proposed.length!==schedule.length)throw TypeError('Complete transport dispatch depths required');
          dispatchDepths=Array.from({length:schedule.length},(_,index)=>{
            const depth=proposed[index];
            if(!Object.prototype.hasOwnProperty.call(proposed,index)||!Number.isSafeInteger(depth)||depth<1||depth>schedule[index].depth)
              throw TypeError('Transport dispatch depth exceeds declared stage bound');
            return depth;
          });
        }
        const view = snapshot(slot, width, height);
        if (options.prepareIndirect !== undefined && typeof options.prepareIndirect !== 'function') throw TypeError('Transport indirect preparation must be a function');
        let admission = null;
        if (options.prepareIndirect) {
          const depths = options.indirectDepths ?? [1];
          if (!Array.isArray(depths) || !depths.length || depths.length > 8 || new Set(depths).size !== depths.length
            || Array.from(depths).some(depth => !Number.isSafeInteger(depth) || depth < 1 || depth > maxDepth))
            throw TypeError('Invalid transport indirect depth banks');
          // Each stage retains its real Z depth. Unprepared banks fall back.
          if (schedule.every((stage,index) => depths.includes(dispatchDepths?.[index]??stage.depth))) admission = options.prepareIndirect(view.plan);
        }
        let groupedPass = null;
        // All stages share scene/effects layouts; state lasts only for this pass.
        let sharedBindingsSet = false;
        let boundScene;
        let boundGroup2;
        let boundOffset;
        try {
        groupedPass = profileStages ? null : encoder.beginComputePass({ label: `${label}-tiled-light-transport` });
        for (const [tileIndex, tile] of view.plan.tiles.entries()) for (const [stageIndex,stage] of schedule.entries()) {
          if(mask&&!mask[stageIndex])continue;
          // Split only diagnostics, retaining tile-major dependencies and scratch reuse.
          const pass = groupedPass ?? encoder.beginComputePass({ label: `${label}-stage-${stage.id}` });
          if (!groupedPass) {
            sharedBindingsSet = false;
            boundScene = undefined;
            boundGroup2 = undefined;
            boundOffset = undefined;
          }
          try {
          pass.setPipeline(pipelines[stage.id]);
          const stageScene = resolveSceneBindGroup ? resolveSceneBindGroup(scene, stage.id) : scene;
          if (!sharedBindingsSet || boundScene !== stageScene) {
            pass.setBindGroup(0, stageScene);
            pass.setBindGroup(1, effects);
            sharedBindingsSet = true;
            boundScene = stageScene;
          }
          const group2 = view.groups[auxiliaryKeys.get(stage.id) ?? (stage.readonly ? 'read' : 'write')];
          const offset = tile.dynamicOffset;
          if (boundGroup2 !== group2 || boundOffset !== offset) {
            pass.setBindGroup(2, group2, [offset]);
            boundGroup2 = group2;
            boundOffset = offset;
          }
          const depth=dispatchDepths?.[stageIndex]??stage.depth;
          if (admission) admission.dispatch(pass, tileIndex, depth);
          else pass.dispatchWorkgroups(tile.workgroupsX, tile.workgroupsY, depth);
          } finally { if (profileStages) pass.end(); }
        }
        } finally { try { groupedPass?.end(); } finally { admission?.finish(); } }
      },
      dispose() {
        if (disposed) return;
        disposed = true; scratch.destroy(); auxiliary?.destroy();
        for (const view of snapshots.values()) view.parameters.destroy();
        for (const buffer of retired) buffer.destroy();
        snapshots.clear(); retired.length = 0;
      },
    };
  }
  function createWebGPUGlassTransport(options) {
    return createWebGPUTransport({ ...options, stages: options.stages || window.EngineRayPassManifest.GLASS_TRANSPORT_STAGES, label: 'glass' });
  }
  window.EngineWebGPUGlassTransport = { createWebGPUGlassTransport, createWebGPUTransport };
})();
