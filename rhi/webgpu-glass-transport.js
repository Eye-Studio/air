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
    preferredTileEdge = preferredTileEdgeRequested(recordStride), resolveDispatchDepths,
    optionalStageIds = [], resolveDispatchMask }) {
    if (resolveDispatchMask !== undefined && typeof resolveDispatchMask !== 'function') {
      throw TypeError('Transport dispatch mask resolver must be a function');
    }
    if (resolveDispatchDepths !== undefined && typeof resolveDispatchDepths !== 'function') {
      throw TypeError('Transport dispatch depth resolver must be a function');
    }
    const maxDepth = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
    if (!Array.isArray(stages) || !stages.length) throw new Error('Transport stages required');
    const schedule = stages.map(stage => {
      const depth = stage.workgroupsZ ?? 1;
      if (!Number.isSafeInteger(depth) || depth < 1 || depth > maxDepth) {
        throw new Error(`Invalid ${label} stage dispatch depth`);
      }
      return Object.freeze({ id: stage.id, readonly: stage.readonly, depth });
    });
    const optionalIds = new Set();
    if (!Array.isArray(optionalStageIds)) throw TypeError('Invalid transport optional stage IDs');
    for (let index = 0; index < optionalStageIds.length; index++) {
      const id = optionalStageIds[index];
      if (!Object.prototype.hasOwnProperty.call(optionalStageIds, index)
        || typeof id !== 'string' || !schedule.some(stage => stage.id === id) || optionalIds.has(id)) {
        throw TypeError('Invalid transport optional stage IDs: unique known IDs required');
      }
      optionalIds.add(id);
    }
    const api = window.EngineGlassTransportPlan;
    const base = api.selectTilePlan({ viewWidth: targetWidth, viewHeight: targetHeight, recordStride, limits: device.limits, preferredTileEdge });
    const scratch = device.createBuffer({ label: `${label}-tile-scratch`, size: base.scratchBytes, usage: GPUBufferUsage.STORAGE });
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
        for (const key of ['write', 'read']) groups[key] = device.createBindGroup({ layout: layouts[key], entries: [
          { binding: 0, resource: { buffer: scratch } },
          { binding: 1, resource: { buffer: parameters, size: 16 } },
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
        const explicitMask = options.dispatchMask;
        const dispatchMask = explicitMask !== undefined ? explicitMask : resolveDispatchMask?.(options.sourceDemand);
        let mask = null;
        if (dispatchMask !== undefined && dispatchMask !== null) {
          if (!Array.isArray(dispatchMask) || dispatchMask.length !== schedule.length) {
            throw TypeError('Invalid transport dispatch mask: complete schedule required');
          }
          mask = Object.freeze(schedule.map((stage, index) => {
            const active = dispatchMask[index];
            if (!Object.prototype.hasOwnProperty.call(dispatchMask, index) || typeof active !== 'boolean'
              || (!active && !optionalIds.has(stage.id))) {
              throw TypeError('Invalid transport dispatch mask: boolean required, only optional stages may be skipped');
            }
            return active;
          }));
          if (!mask.some(Boolean)) throw TypeError('Invalid transport dispatch mask: active stage required');
        } else if (explicitMask === null) {
          throw TypeError('Invalid transport dispatch mask: complete schedule required');
        }
        const explicitDepths = options.dispatchDepths;
        const dispatchDepths = explicitDepths !== undefined ? explicitDepths : resolveDispatchDepths?.(options.shadowMode);
        let effectiveSchedule = schedule;
        if (dispatchDepths !== undefined && dispatchDepths !== null) {
          if (!Array.isArray(dispatchDepths) || dispatchDepths.length !== schedule.length) {
            throw TypeError('Invalid transport dispatch depths: complete schedule required');
          }
          // Snapshot by occurrence, not pipeline ID, before allocation or host callbacks.
          effectiveSchedule = Object.freeze(schedule.map((stage, index) => {
            const depth = dispatchDepths[index];
            if (!Object.prototype.hasOwnProperty.call(dispatchDepths, index)
              || !Number.isSafeInteger(depth) || depth < 1 || depth > stage.depth) {
              throw TypeError('Invalid transport dispatch depths: bounded integer required for every stage');
            }
            return Object.freeze({ ...stage, depth });
          }));
        } else if (explicitDepths === null) {
          throw TypeError('Invalid transport dispatch depths: complete schedule required');
        }
        // Keep original occurrence indices until both complete inputs are snapshotted.
        if (mask) effectiveSchedule = Object.freeze(effectiveSchedule.filter((stage, index) => mask[index]));
        const view = snapshot(slot, width, height);
        if (options.prepareIndirect !== undefined && typeof options.prepareIndirect !== 'function') throw TypeError('Transport indirect preparation must be a function');
        let admission = null;
        if (options.prepareIndirect) {
          const depths = options.indirectDepths ?? [1];
          if (!Array.isArray(depths) || !depths.length || depths.length > 8 || new Set(depths).size !== depths.length
            || Array.from(depths).some(depth => !Number.isSafeInteger(depth) || depth < 1 || depth > maxDepth))
            throw TypeError('Invalid transport indirect depth banks');
          // Each stage retains its real Z depth. Unprepared banks fall back.
          if (effectiveSchedule.every(stage => depths.includes(stage.depth))) admission = options.prepareIndirect(view.plan);
        }
        let groupedPass = null;
        // All stages share scene/effects layouts; state lasts only for this pass.
        let sharedBindingsSet = false;
        let boundGroup2;
        let boundOffset;
        try {
        groupedPass = profileStages ? null : encoder.beginComputePass({ label: `${label}-tiled-light-transport` });
        for (const [tileIndex, tile] of view.plan.tiles.entries()) for (const stage of effectiveSchedule) {
          // Split only diagnostics, retaining tile-major dependencies and scratch reuse.
          const pass = groupedPass ?? encoder.beginComputePass({ label: `${label}-stage-${stage.id}` });
          if (!groupedPass) {
            sharedBindingsSet = false;
            boundGroup2 = undefined;
            boundOffset = undefined;
          }
          try {
          pass.setPipeline(pipelines[stage.id]);
          if (!sharedBindingsSet) {
            pass.setBindGroup(0, scene);
            pass.setBindGroup(1, effects);
            sharedBindingsSet = true;
          }
          const group2 = view.groups[stage.readonly ? 'read' : 'write'];
          const offset = tile.dynamicOffset;
          if (boundGroup2 !== group2 || boundOffset !== offset) {
            pass.setBindGroup(2, group2, [offset]);
            boundGroup2 = group2;
            boundOffset = offset;
          }
          if (admission) admission.dispatch(pass, tileIndex, stage.depth);
          else pass.dispatchWorkgroups(tile.workgroupsX, tile.workgroupsY, stage.depth);
          } finally { if (profileStages) pass.end(); }
        }
        } finally { try { groupedPass?.end(); } finally { admission?.finish(); } }
      },
      dispose() {
        if (disposed) return;
        disposed = true; scratch.destroy();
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
