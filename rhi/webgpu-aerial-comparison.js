(function () {
  function metadataCopy(value, depth = 0, budget = { nodes: 0 }) {
    if (++budget.nodes > 4096 || depth > 16) throw TypeError('Comparison metadata budget');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (!value || typeof value !== 'object' || Object.getOwnPropertySymbols(value).length) throw TypeError('Plain JSON metadata required');
    const proto = Object.getPrototypeOf(value), array = Array.isArray(value);
    if (!array && proto !== null && Object.getPrototypeOf(proto) !== null) throw TypeError('Plain JSON metadata required');
    const descriptors = Object.getOwnPropertyDescriptors(value), result = array ? [] : {};
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (array && key === 'length') continue;
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
          || ['__proto__', 'constructor', 'prototype'].includes(key)) throw TypeError('Metadata accessors/reserved keys unsupported');
      if (array && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) throw TypeError('Plain JSON array required');
      result[key] = metadataCopy(descriptor.value, depth + 1, budget);
    }
    if (array && Object.keys(result).length !== value.length) throw TypeError('Metadata array holes unsupported');
    return Object.freeze(result);
  }
  function create({ device, createFieldOwner, analyze }) {
    if (!device || typeof createFieldOwner !== 'function' || typeof analyze !== 'function'
        || ['createTexture', 'createBuffer', 'createBindGroup', 'pushErrorScope', 'popErrorScope'].some(k => typeof device[k] !== 'function')
        || typeof device.queue?.writeBuffer !== 'function' || typeof device.queue?.writeTexture !== 'function'
        || typeof device.queue?.onSubmittedWorkDone !== 'function') {
      throw TypeError('Aerial comparison dependencies required');
    }
    let active = null, closed = false, closeJob = null, state = 'idle', error = null, metadata = null;
    const jobs = new Set();
    const message = failure => String(failure?.message ?? failure);
    function track(promise) {
      jobs.add(promise); promise.finally(() => jobs.delete(promise)).catch(() => {}); return promise;
    }
    function settle(record, failure, result, success = false) {
      if (record.settled) return;
      record.settled = true;
      if (!success) { error = message(failure); record.reject(failure); }
      else record.resolve(result);
    }
    function cleanup(record) {
      for (const buffer of record.buffers) {
        if (buffer.mapState === 'mapped' || buffer.mapState === 'pending') buffer.unmap();
        buffer.destroy();
      }
      record.referenceField?.dispose?.();
      record.field?.dispose?.();
      for (const texture of record.textures) texture.destroy();
      if (active === record) active = null;
      state = closed ? 'closed' : record.settled && error !== null ? 'error' : 'complete';
    }
    function request() {
      if (closed) return Promise.reject(Error('Aerial comparison closed'));
      if (active) return active.promise;
      const record = { buffers: [], textures: [], field: null, encoded: false, submitted: false, settled: false, hasEncodeError: false };
      record.promise = new Promise((resolve, reject) => { record.resolve = resolve; record.reject = reject; });
      record.promise.catch(() => {});
      active = record; state = 'requested'; error = null; metadata = null;
      return record.promise;
    }
    function encode(args) {
      const record = active;
      if (closed || !record || record.encoded || record.submitted) return false;
      let scope = false;
      try {
        const { encoder, canonicalPipeline, runtime, referenceRuntime, sceneBindGroup, views, input,
          omitCandidateProducer = false,
          targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX = 0 } = args;
        const completeRuntime = value => value?.producer && value.resolve && value.producerLayout && value.resolveLayout;
        if (typeof omitCandidateProducer !== 'boolean') throw TypeError('Comparison omission flag must be boolean');
        if (referenceRuntime !== undefined && !completeRuntime(referenceRuntime)) throw TypeError('Comparison reference runtime incomplete');
        for (const n of [targetWidth, targetHeight, viewWidth, viewHeight]) if (!Number.isSafeInteger(n) || n < 1) throw RangeError('Comparison dimensions');
        const limit = device.limits?.maxTextureDimension2D ?? 8192;
        if (viewWidth * viewHeight > 1000000 || targetWidth * targetHeight > 2000000
            || targetWidth > limit || targetHeight > limit || !Number.isSafeInteger(viewOffsetX) || viewOffsetX < 0
            || viewOffsetX + viewWidth > targetWidth || viewHeight > targetHeight) throw RangeError('Comparison rectangle/budget');
        const source = { litColor: 'litColorView', fxScratch: 'fxScratchView', fxTemp: 'fxTempView' }[input];
        if (!source || !views?.[source] || !sceneBindGroup || !runtime?.producer || !runtime.resolve
            || !runtime.producerLayout || !runtime.resolveLayout
            || (referenceRuntime === undefined && !canonicalPipeline?.getBindGroupLayout)
            || !encoder?.beginComputePass || !encoder.copyTextureToBuffer
            || [0, 1, 2, 3].some(i => !views[`gbufHit${i}View`])) throw TypeError('Comparison inputs incomplete');
        record.metadata = metadataCopy(args.metadata === undefined ? {} : args.metadata);
        if (JSON.stringify(record.metadata).length > 65536) throw RangeError('Comparison metadata budget');
        metadata = record.metadata;
        record.width = viewWidth; record.height = viewHeight;
        record.bytesPerRow = Math.ceil(viewWidth * 8 / 256) * 256;
        const size = record.bytesPerRow * viewHeight;
        if (size > (device.limits?.maxBufferSize ?? 268435456)) throw RangeError('Comparison buffer device limit');
        device.pushErrorScope('validation'); scope = true;
        const texturePoison = new Uint16Array(targetWidth * targetHeight * 4); texturePoison.fill(0x7e00);
        for (const label of ['canonical', 'field']) {
          const texture = device.createTexture({ label: `aerial-comparison-${label}`, size: [targetWidth, targetHeight],
            format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
          record.textures.push(texture);
          device.queue.writeTexture({ texture }, texturePoison, { bytesPerRow: targetWidth * 8, rowsPerImage: targetHeight }, [targetWidth, targetHeight]);
          const buffer = device.createBuffer({ label: `aerial-comparison-${label}-readback`, size,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
          record.buffers.push(buffer);
          // Independent queue poison catches invalid encoders and omitted copies.
          const poison = new Uint16Array(size / 2); poison.fill(0x7e00); device.queue.writeBuffer(buffer, 0, poison);
        }
        const outputViews = record.textures.map(texture => texture.createView());
        const group = referenceRuntime === undefined ? device.createBindGroup({ layout: canonicalPipeline.getBindGroupLayout(1), entries: [
          ...[0, 1, 2, 3].map(binding => ({ binding, resource: views[`gbufHit${binding}View`] })),
          { binding: 5, resource: outputViews[0] }, { binding: 9, resource: views[source] },
        ] }) : null;
        record.field = createFieldOwner({ device });
        if (typeof record.field?.encode !== 'function' || typeof record.field.dispose !== 'function') throw TypeError('Private field owner required');
        if (referenceRuntime !== undefined) {
          record.referenceField = createFieldOwner({ device });
          if (record.referenceField === record.field) { record.referenceField = null; throw TypeError('Separate reference field owner required'); }
          if (typeof record.referenceField?.encode !== 'function' || typeof record.referenceField.dispose !== 'function') throw TypeError('Private reference field owner required');
        }
        record.encoded = true; // From here cleanup must wait for submit or explicit encoder discard.
        if (record.referenceField) {
          record.referenceField.encode({ encoder, runtime: referenceRuntime, sceneBindGroup,
            views: { ...views, fxColorView: outputViews[0] }, input,
            targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX });
        } else {
          const pass = encoder.beginComputePass({ label: 'aerial-comparison-canonical' });
          try {
            pass.setPipeline(canonicalPipeline); pass.setBindGroup(0, sceneBindGroup); pass.setBindGroup(1, group);
            pass.dispatchWorkgroups(Math.ceil(viewWidth / 8), Math.ceil(viewHeight / 8));
          } finally { pass.end(); }
        }
        // QA negative control: resolve still executes against the unproduced private field.
        const candidateEncoder = omitCandidateProducer ? new Proxy(encoder, { get(target, key) {
          if (key === 'beginComputePass') return descriptor => descriptor?.label === 'aerial-field-produce'
            ? { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }
            : target.beginComputePass(descriptor);
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        } }) : encoder;
        record.field.encode({ encoder: candidateEncoder, runtime, sceneBindGroup, views: { ...views, fxColorView: outputViews[1] }, input,
          targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX });
        for (let i = 0; i < 2; i++) encoder.copyTextureToBuffer(
          { texture: record.textures[i], origin: [viewOffsetX, 0, 0] },
          { buffer: record.buffers[i], bytesPerRow: record.bytesPerRow, rowsPerImage: viewHeight }, [viewWidth, viewHeight]);
        state = 'encoded'; return true;
      } catch (failure) {
        record.hasEncodeError = true; settle(record, failure); state = 'error';
        if (!record.encoded) cleanup(record);
        return false;
      } finally {
        if (scope) {
          try { record.validation = track(Promise.resolve(device.popErrorScope())); }
          catch (failure) { record.validation = track(Promise.reject(failure)); }
          record.validation.catch(() => {});
        }
      }
    }
    function submitted() {
      const record = active;
      if (!record || !record.encoded || record.submitted) return;
      record.submitted = true; state = closed ? 'closed' : 'mapping';
      track((async () => {
        let timer = null;
        try {
          if (record.hasEncodeError) { await device.queue.onSubmittedWorkDone(); return; }
          const maps = record.buffers.map(buffer => Promise.resolve().then(() => buffer.mapAsync(GPUMapMode.READ)));
          let timedOut = false;
          timer = setTimeout(() => {
            timedOut = true;
            for (const buffer of record.buffers) if (buffer.mapState === 'pending' || buffer.mapState === 'mapped') buffer.unmap();
          }, 15000);
          const results = await Promise.allSettled(maps);
          clearTimeout(timer); timer = null;
          const validation = await record.validation;
          if (timedOut) throw Error('Aerial comparison map timeout');
          const failure = results.find(result => result.status === 'rejected');
          if (failure) throw failure.reason;
          if (validation) throw Error('Aerial comparison validation: ' + message(validation));
          if (closed) throw Error('Aerial comparison closed');
          const [baseline, candidate] = record.buffers.map(buffer => new Uint8Array(buffer.getMappedRange().slice(0)));
          const analysis = analyze({ width: record.width, height: record.height, bytesPerRow: record.bytesPerRow, baseline, candidate });
          if (analysis && typeof analysis.then === 'function') { Promise.resolve(analysis).catch(() => {}); throw TypeError('Synchronous HDR analyzer required'); }
          settle(record, null, Object.freeze({ metadata: record.metadata, width: record.width, height: record.height,
            bytesPerRow: record.bytesPerRow, analysis }), true);
        } catch (failure) { settle(record, failure); }
        finally { if (timer !== null) clearTimeout(timer); cleanup(record); }
      })());
    }
    // Caller MUST discard the unsubmitted encoder; these resources may already be referenced by it.
    function abortUnsubmitted(reason = Error('Aerial comparison submission aborted')) {
      const record = active;
      if (!record || record.submitted) return false;
      settle(record, reason); cleanup(record); return true;
    }
    function close() {
      if (closeJob) return closeJob;
      closed = true; state = 'closed';
      if (active) {
        settle(active, Error('Aerial comparison closed'));
        if (!active.submitted) cleanup(active);
      }
      closeJob = Promise.allSettled([...jobs]).then(() => undefined);
      return closeJob;
    }
    return Object.freeze({ request, encode, submitted, abortUnsubmitted, close,
      getStatus: () => Object.freeze({ state, pending: !!active, metadata, error }) });
  }
  window.EngineWebGPUAerialComparison = Object.freeze({ create });
})();
