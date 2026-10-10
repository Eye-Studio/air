(function () {
  function stageProfilingRequested(label) {
    try {
      const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
      return params.get('framePerf') === '1' && params.get('gpuPassPerf') === '1'
        && params.get('gpuStagePerf') === label;
    } catch { return false; }
  }

  function createWebGPUTransport({ device, layouts, recordStride, targetWidth, targetHeight, stages, label }) {
    const maxDepth = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
    if (!Array.isArray(stages) || !stages.length) throw new Error('Transport stages required');
    const schedule = stages.map(stage => {
      const depth = stage.workgroupsZ ?? 1;
      if (!Number.isSafeInteger(depth) || depth < 1 || depth > maxDepth) {
        throw new Error(`Invalid ${label} stage dispatch depth`);
      }
      return Object.freeze({ id: stage.id, readonly: stage.readonly, depth });
    });
    const api = window.EngineGlassTransportPlan;
    const base = api.createPlan({ viewWidth: targetWidth, viewHeight: targetHeight, recordStride, limits: device.limits });
    const scratch = device.createBuffer({ label: `${label}-tile-scratch`, size: base.scratchBytes, usage: GPUBufferUsage.STORAGE });
    const snapshots = new Map();
    const retired = [];
    const profileStages = stageProfilingRequested(label);
    let disposed = false;
    function snapshot(slot, width, height) {
      const previous = snapshots.get(slot);
      if (previous?.plan.width === width && previous.plan.height === height) return previous;
      const plan = api.createPlan({ viewWidth: width, viewHeight: height, targetWidth, targetHeight, recordStride, limits: device.limits });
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
      encode(encoder, pipelines, scene, effects, width, height, slot, profileOverride = null) {
        if (disposed) throw new Error(`${label} resources disposed`);
        if (profileOverride !== null && typeof profileOverride !== 'boolean') throw new Error('Invalid stage profiling override');
        const splitStages = profileOverride ?? profileStages;
        if (!Number.isSafeInteger(slot) || slot < 0) throw new Error(`Invalid ${label} view slot`);
        const view = snapshot(slot, width, height);
        const groupedPass = splitStages ? null
          : encoder.beginComputePass({ label: `${label}-tiled-light-transport` });
        // All stages share the explicit scene/effects layout prefix. Bind it once
        // per pass; pipeline changes do not invalidate compatible prefix groups.
        if (groupedPass) {
          groupedPass.setBindGroup(0, scene);
          groupedPass.setBindGroup(1, effects);
        }
        let previousGroup = null;
        let previousOffset = -1;
        for (const tile of view.plan.tiles) for (const stage of schedule) {
          // Split only diagnostics, retaining tile-major dependencies and scratch reuse.
          const pass = groupedPass ?? encoder.beginComputePass({ label: `${label}-stage-${stage.id}` });
          pass.setPipeline(pipelines[stage.id]);
          if (splitStages) {
            pass.setBindGroup(0, scene);
            pass.setBindGroup(1, effects);
          }
          const group = view.groups[stage.readonly ? 'read' : 'write'];
          if (splitStages || group !== previousGroup || tile.dynamicOffset !== previousOffset) {
            pass.setBindGroup(2, group, [tile.dynamicOffset]);
            previousGroup = group;
            previousOffset = tile.dynamicOffset;
          }
          pass.dispatchWorkgroups(tile.workgroupsX, tile.workgroupsY, stage.depth);
          if (splitStages) pass.end();
        }
        groupedPass?.end();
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
    return createWebGPUTransport({ ...options, stages: window.EngineRayPassManifest.GLASS_TRANSPORT_STAGES, label: 'glass' });
  }
  window.EngineWebGPUGlassTransport = { createWebGPUGlassTransport, createWebGPUTransport };
})();
