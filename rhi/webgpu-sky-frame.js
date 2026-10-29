(function () {
  'use strict';

  function create({ device, pipeline, outputLayout, emptyLayout, skyViewLut = null } = {}) {
    if (!device || !pipeline || !outputLayout) {
      throw new TypeError('SkyFrame requires device, pipeline and outputLayout');
    }
    if (skyViewLut && (!skyViewLut.pipeline || !skyViewLut.outputLayout
      || !Number.isSafeInteger(skyViewLut.width) || !Number.isSafeInteger(skyViewLut.height)
      || skyViewLut.width < 1 || skyViewLut.height < 1)) throw TypeError('Invalid SkyView LUT resources');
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
    const pending = new Map();
    let disposed = false;
    let cachePoisoned = false;
    const onGpuError = () => {
      // submit() can return before asynchronous validation rejects its commands.
      // After an uncaptured error this owner no longer trusts cached GPU contents.
      cachePoisoned = true;
      for (const allocation of allocations.values()) allocation.skyValid = null;
      pending.clear();
    };
    if (skyViewLut) device.addEventListener?.('uncapturederror', onGpuError);

    // Exact packed-f32 inputs read by the selected sky-view producer closure.
    const skyUniformIndices = [4, 5, 6, 40, 41, 42, 43, 46, 47, 48, 56, 57, 58, 59, 89];

    function sameInputs(a, b) {
      return !!a && !!b && a.terrain === b.terrain && a.relief === b.relief
        && a.bits.every((value, index) => value === b.bits[index]);
    }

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
        let texture = null, view = null;
        try {
          if (skyViewLut) {
            texture = device.createTexture({ label: 'pro-skyViewLut',
              size: [skyViewLut.width, skyViewLut.height], format: 'rgba16float',
              usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
            view = texture.createView();
          }
        } catch (error) { buffer.destroy(); texture?.destroy(); throw error; }
        allocation = { buffer, texture, view, outputGroup: null, skyOutputGroup: null,
          skyInputs: null, skyValid: null };
        allocations.set(key, allocation);
      }
      return allocation.buffer;
    }

    function allocateSkyView(key) {
      assertLive();
      if (!skyViewLut) throw Error('SkyView LUT is absent');
      allocate(key);
      return allocations.get(key).view;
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
      if (skyViewLut && !allocation.skyOutputGroup) {
        allocation.skyOutputGroup = device.createBindGroup({ label: 'pro-skyViewLut-output',
          layout: skyViewLut.outputLayout, entries: [{ binding: 0, resource: allocation.view }] });
      }
      registrations.set(sceneBindGroup, {
        key, producerSceneBindGroup, outputGroup: allocation.outputGroup, skyOutputGroup: allocation.skyOutputGroup,
      });
    }

    function beginFrame() {
      assertLive();
      // An encoder abandoned before publication cannot establish cached contents.
      for (const entries of pending.values()) for (const allocation of entries.keys()) allocation.skyValid = null;
      pending.clear();
      for (const allocation of allocations.values()) allocation.skyInputs = null;
      produced.clear();
    }

    function setSkyViewInputs(sceneBindGroup, uniforms, terrain, relief) {
      assertAvailable(sceneBindGroup);
      if (!skyViewLut) return;
      const allocation = allocations.get(registrations.get(sceneBindGroup).key);
      allocation.skyInputs = null;
      if (!(uniforms instanceof Float32Array) || uniforms.length < 90
        || !terrain || typeof terrain !== 'object' || !relief || typeof relief !== 'object'
        || skyUniformIndices.some(index => !Number.isFinite(uniforms[index]))) return;
      const words = new Uint32Array(uniforms.buffer, uniforms.byteOffset, uniforms.length);
      allocation.skyInputs = { terrain, relief, bits: skyUniformIndices.map(index => words[index]) };
    }

    function afterSubmit(encoder) {
      assertLive();
      const entries = pending.get(encoder);
      if (!entries) return;
      for (const [allocation, inputs] of entries) allocation.skyValid = inputs;
      pending.delete(encoder);
    }

    function abort(encoder) {
      if (disposed) return;
      const entries = pending.get(encoder);
      if (!entries) return;
      for (const allocation of entries.keys()) allocation.skyValid = null;
      pending.delete(encoder);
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
      const allocation = allocations.get(registration.key);
      if (skyViewLut && (cachePoisoned || !sameInputs(allocation.skyInputs, allocation.skyValid))) {
        // Retain no valid entry until this encoder is successfully submitted.
        allocation.skyValid = null;
        const skyPass = encoder.beginComputePass({ label: 'pro-skyViewLut' });
        try {
          skyPass.setPipeline(skyViewLut.pipeline);
          skyPass.setBindGroup(0, registration.producerSceneBindGroup);
          skyPass.setBindGroup(1, emptyGroup);
          skyPass.setBindGroup(2, registration.skyOutputGroup);
          skyPass.dispatchWorkgroups(Math.ceil(skyViewLut.width / 8), Math.ceil(skyViewLut.height / 8));
        } finally { skyPass.end(); }
        let entries = pending.get(encoder);
        if (!entries) pending.set(encoder, entries = new Map());
        entries.set(allocation, allocation.skyInputs);
      }
    }

    // The caller must stop submissions and preserve immutable inputs through all late consumers.
    function destroy() {
      if (disposed) return;
      disposed = true;
      if (skyViewLut) device.removeEventListener?.('uncapturederror', onGpuError);
      for (const { buffer, texture } of allocations.values()) { buffer.destroy(); texture?.destroy(); }
      allocations.clear();
      registrations = new WeakMap();
      produced.clear();
      pending.clear();
    }

    return { allocate, allocateSkyView, register, beginFrame, assertAvailable,
      setSkyViewInputs, afterSubmit, abort, encode, destroy };
  }

  window.EngineWebGPUSkyFrame = { create };
})();
