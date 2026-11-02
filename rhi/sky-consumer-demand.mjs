import { createSpecularSkyDemandWGSL, createPrimarySkyDemandWGSL, decodeSkyConsumerDemand } from '../shaders/webgpu/sky-consumer-demand.mjs';

export async function createSpecularSkyDemandRuntime(device, graph) {
  return createRuntime(device, createSpecularSkyDemandWGSL(graph), 'specular');
}

export async function createPrimarySkyDemandRuntime(device) {
  return createRuntime(device, createPrimarySkyDemandWGSL(), 'primary');
}

async function createRuntime(device, code, kind) {
  const layout = device.createBindGroupLayout({ label: 'sky-demand', entries: [
    { binding: 0, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } },
    kind === 'primary' ? { binding: 1, visibility: 4, texture: { sampleType: 'unfilterable-float' } }
      : { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 384 } },
    { binding: 2, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } },
  ] });
  const module = device.createShaderModule({ label: 'sky-demand', code });
  const errors = (await module.getCompilationInfo()).messages.filter(item => item.type === 'error');
  if (errors.length) throw Error(errors.map(item => item.message).join('\n'));
  const pipeline = await device.createComputePipelineAsync({ label: 'sky-demand',
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module, entryPoint: 'skyDemandMain' } });
  return Object.freeze({ layout, pipeline, kind });
}

// One bounded asynchronous observation, not a transport or radiance cache.
// Call only on sampled frames; no map/wait is placed on the render critical path.
export function createSkyConsumerDemandObserver({ device, runtime, maxTiles = 1024 }) {
  if (!runtime?.layout || !runtime.pipeline || !Number.isSafeInteger(maxTiles) || maxTiles < 1 || maxTiles > 4096)
    throw TypeError('Sky demand runtime/budget required');
  let active = null, closed = false, failure = null, disposal = null;
  const destroy = item => { for (const buffer of item.buffers) buffer.destroy(); };
  const fail = error => { failure ??= error instanceof Error ? error : Error(String(error)); return failure; };

  function begin({ encoder, frame, viewSlot, viewWidth, viewHeight, viewOffsetX = 0, bankKey, stageId = 'specularExpand' }) {
    if (closed || failure) throw failure ?? Error('Sky demand observer closed');
    if (active) return null;
    if (!encoder || typeof encoder.clearBuffer !== 'function' || !Number.isSafeInteger(frame) || frame < 0
        || !Number.isSafeInteger(viewSlot) || viewSlot < 0
        || !Number.isSafeInteger(viewWidth) || viewWidth < 1
        || !Number.isSafeInteger(viewHeight) || viewHeight < 1
        || !Number.isSafeInteger(viewOffsetX) || viewOffsetX < 0 || viewOffsetX + viewWidth > 0xffffffff
        || viewWidth * viewHeight > 0xffffffff || typeof bankKey !== 'string' || !bankKey
        || typeof stageId !== 'string' || !stageId)
      throw TypeError('Sky demand immutable frame identity required');
    const stamp = Object.freeze({ frame, viewSlot, viewWidth, viewHeight, viewOffsetX, bankKey });
    const item = { buffers: [], state: 'encoding', next: 0, pixels: 0, plan: null, promise: null };
    const buffer = descriptor => {
      const value = device.createBuffer(descriptor); item.buffers.push(value); return value;
    };
    let totals, readback;
    try {
      totals = buffer({ label: 'sky-demand-totals', size: 16, usage: 128 | 8 | 4 });
      readback = buffer({ label: 'sky-demand-readback', size: 16, usage: 1 | 8 });
      encoder.clearBuffer(totals);
    } catch (error) { destroy(item); throw error; }
    active = item;
    const encoding = () => {
      if (item !== active || item.state !== 'encoding' || failure) throw failure ?? Error('Sky demand not encoding');
    };
    const stageObserver = Object.freeze({ stageId,
      encode({ pass, scratch, plan, tile, tileIndex, slot }) {
        encoding();
        try {
          if (slot !== viewSlot || plan?.width !== viewWidth || plan?.height !== viewHeight
              || !Array.isArray(plan.tiles) || plan.tiles.length > maxTiles || !plan.tiles.length
              || tileIndex !== item.next || plan.tiles[tileIndex] !== tile
              || item.plan && item.plan !== plan
              || !Number.isSafeInteger(tile.width) || tile.width < 1
              || !Number.isSafeInteger(tile.height) || tile.height < 1)
            throw Error('Sky demand tile/view ownership mismatch');
          const count = tile.width * tile.height;
          const groups = Math.ceil(count / 64);
          if (groups > (device.limits?.maxComputeWorkgroupsPerDimension ?? 65535)
              || item.pixels + count > viewWidth * viewHeight)
            throw Error('Sky demand dispatch budget exceeded');
          const uniform = buffer({ label: 'sky-demand-tile', size: 16, usage: 64, mappedAtCreation: true });
          if (runtime.kind === 'primary' && (plan.tiles.length !== 1 || tile.width !== viewWidth || tile.height !== viewHeight))
            throw Error('Primary sky demand requires a full current view');
          new Uint32Array(uniform.getMappedRange()).set([count, tile.width, viewOffsetX, 0]); uniform.unmap();
          const group = device.createBindGroup({ layout: runtime.layout, entries: [
            { binding: 0, resource: { buffer: uniform } },
            { binding: 1, resource: runtime.kind === 'primary' ? scratch : { buffer: scratch } },
            { binding: 2, resource: { buffer: totals } },
          ] });
          pass.setPipeline(runtime.pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(groups);
          item.plan = plan; item.next++; item.pixels += count;
        } catch (error) { throw fail(error); }
      },
    });
    return Object.freeze({ stamp, stageObserver,
      seal(value) {
        encoding();
        try {
          if (value !== encoder || !item.plan || item.next !== item.plan.tiles.length
              || item.pixels !== viewWidth * viewHeight) throw Error('Incomplete sky demand frame');
          encoder.copyBufferToBuffer(totals, 0, readback, 0, 16); item.state = 'sealed';
        } catch (error) { throw fail(error); }
      },
      // Only invoke AFTER successful queue.submit of the encoder above.
      afterSubmit() {
        if (item !== active || item.state !== 'sealed') throw Error('Sky demand submission order');
        item.state = 'submitted';
        item.promise = (async () => {
          try {
            await readback.mapAsync(1);
            const words = new Uint32Array(readback.getMappedRange()).slice();
            const counts = decodeSkyConsumerDemand(words, viewWidth * viewHeight);
            return Object.freeze({ ...stamp, ...counts });
          } catch (error) { throw fail(error); }
          finally {
            if (readback.mapState === 'mapped') readback.unmap();
            destroy(item); if (active === item) active = null;
          }
        })();
        return item.promise;
      },
      // Caller must discard any encoder containing this observation first.
      abortUnsubmitted() {
        if (item.state === 'submitted') throw Error('Cannot abort submitted sky demand');
        if (active !== item) return;
        item.state = 'aborted'; destroy(item); active = null;
      },
    });
  }
  return Object.freeze({ begin,
    getStatus: () => Object.freeze({ state: closed ? 'closed' : failure ? 'failed' : active?.state ?? 'idle', error: failure?.message ?? null }),
    dispose() {
      if (disposal) return disposal;
      if (active && active.state !== 'submitted') return Promise.reject(Error('Discard unsubmitted sky demand before disposal'));
      closed = true;
      disposal = active?.promise?.then(() => {}, () => {}) ?? Promise.resolve();
      return disposal;
    },
  });
}
