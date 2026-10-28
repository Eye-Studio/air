(function () {
  'use strict';

  function create({ device, pipeline, outputLayout, emptyLayout } = {}) {
    if (!device || !pipeline || !outputLayout) {
      throw new TypeError('SkyFrame requires device, pipeline and outputLayout');
    }
    const emptyGroup = device.createBindGroup({
      label: 'pro-skyFrame-empty',
      layout: emptyLayout || device.createBindGroupLayout({
        label: 'pro-skyFrame-empty', entries: [],
      }),
      entries: [],
    });
    const allocations = new Map();
    let registrations = new WeakMap();
    const produced = new Set();
    let disposed = false;

    function assertLive() {
      if (disposed) throw new Error('SkyFrame owner is disposed');
    }

    function assertObject(value, name) {
      if (value === null || typeof value !== 'object') {
        throw new TypeError(`SkyFrame ${name} must be a resource object`);
      }
    }

    function allocate(key) {
      assertLive();
      assertObject(key, 'key');
      let allocation = allocations.get(key);
      if (!allocation) {
        const buffer = device.createBuffer({
          label: 'pro-skyFrame', size: 32,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.UNIFORM,
        });
        allocation = { buffer, outputGroup: null };
        allocations.set(key, allocation);
      }
      return allocation.buffer;
    }

    function register(sceneBindGroup, { key, producerSceneBindGroup } = {}) {
      assertLive();
      assertObject(sceneBindGroup, 'scene bind group');
      assertObject(key, 'key');
      const allocation = allocations.get(key);
      if (!allocation) throw new Error('SkyFrame register requires an allocated key');
      assertObject(producerSceneBindGroup, 'producer scene bind group');
      if (sceneBindGroup === producerSceneBindGroup) {
        throw new Error('SkyFrame producer must not alias the consumer scene bind group');
      }
      const previous = registrations.get(sceneBindGroup);
      if (previous) {
        if (previous.key !== key || previous.producerSceneBindGroup !== producerSceneBindGroup) {
          throw new Error('SkyFrame cannot replace an existing registration');
        }
        return;
      }
      if (!allocation.outputGroup) {
        allocation.outputGroup = device.createBindGroup({
          label: 'pro-skyFrame-output', layout: outputLayout,
          entries: [{ binding: 0, resource: { buffer: allocation.buffer, offset: 0, size: 32 } }],
        });
      }
      registrations.set(sceneBindGroup, {
        key, producerSceneBindGroup, outputGroup: allocation.outputGroup,
      });
    }

    function beginFrame() {
      assertLive();
      produced.clear();
    }

    function assertAvailable(sceneBindGroup) {
      assertLive();
      const registration = registrations.get(sceneBindGroup);
      if (!registration) throw new Error('SkyFrame scene bind group is unregistered');
      if (produced.has(registration.key)) {
        throw new Error('SkyFrame key already produced this frame; per-view uniform reuse is unsafe');
      }
    }

    function encode(encoder, sceneBindGroup) {
      assertAvailable(sceneBindGroup);
      const registration = registrations.get(sceneBindGroup);
      if (!encoder || typeof encoder.beginComputePass !== 'function') {
        throw new TypeError('SkyFrame requires a command encoder');
      }
      // Reserve before encoding: a partially encoded pass must not be retried in this frame.
      produced.add(registration.key);
      const pass = encoder.beginComputePass({ label: 'pro-skyFrame' });
      try {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, registration.producerSceneBindGroup);
        pass.setBindGroup(1, emptyGroup);
        pass.setBindGroup(2, registration.outputGroup);
        pass.dispatchWorkgroups(1);
      } finally {
        pass.end();
      }
    }

    // The caller must stop submissions and preserve immutable inputs through all late consumers.
    function destroy() {
      if (disposed) return;
      disposed = true;
      for (const { buffer } of allocations.values()) buffer.destroy();
      allocations.clear();
      registrations = new WeakMap();
      produced.clear();
    }

    return { allocate, register, beginFrame, assertAvailable, encode, destroy };
  }

  window.EngineWebGPUSkyFrame = { create };
})();
