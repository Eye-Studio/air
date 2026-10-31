const MAX_CAPTURE_BYTES = 128 * 1024 * 1024;

/** One QA readback, committed only after its containing frame was submitted.
 * Borrowed source buffers/device are never destroyed by this owner.
 */
export function createTransportWorkloadOwner({ device, getUniforms, getRelief, onStatus = () => {}, timeoutMs = 15000,
  capturePoint = 'after-specularPrepare', getTerrain = null }) {
  if (!device || typeof getUniforms !== 'function' || typeof getRelief !== 'function'
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000
      || !['after-specularPrepare', 'after-specularLighting'].includes(capturePoint)
      || getTerrain !== null && (typeof getTerrain !== 'function' || capturePoint !== 'after-specularLighting')) throw TypeError('Capture owner dependencies');
  let closed = false, request = null, mapping = null;
  const status = value => { try { onStatus(value); } catch { /* UI cannot own GPU cleanup. */ } };
  const destroy = pending => { for (const b of pending?.buffers || []) b.destroy(); };
  function fail(error) {
    const pending = request;
    if (!pending) return;
    request = null; clearTimeout(pending.timer); pending.cancelled = true;
    destroy(pending); pending.reject(error); status({ phase: 'failed', message: String(error?.message ?? error) });
  }
  device.lost?.then(info => { if (request) fail(Error(`Capture device lost: ${info.reason || 'unknown'}`)); });
  function arm(tileIndex) {
    if (closed || request) throw Error('Capture owner closed or busy');
    if (!Number.isSafeInteger(tileIndex) || tileIndex < 0 || tileIndex > 65535) throw RangeError('Capture tile index');
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    // Attach rejection handling immediately; the UI may await this next frame.
    promise.catch(() => {});
    request = { tileIndex, resolve, reject, promise, buffers: [], cancelled: false };
    request.timer = setTimeout(() => fail(Error('Capture request timeout')), timeoutMs);
    status({ phase: 'armed', tileIndex });
    return promise;
  }
  function encode({ encoder, scratch, parameters, dynamicOffset, frame, graph, tileIndex }) {
    const pending = request;
    if (!pending || pending.encoded || tileIndex !== pending.tileIndex) return false;
    const uniform = getUniforms(), relief = getRelief(), terrain = getTerrain?.();
    if (!frame || frame.uniformWrites !== 1 || !uniform || !relief || relief.summary) throw Error('Capture requires one raw mono scene generation');
    if (![frame.ownerSession, frame.serial, frame.width, frame.height].every(n => Number.isSafeInteger(n) && n > 0)
      || !Number.isSafeInteger(frame.resize) || frame.resize < 0) throw Error('Capture frame metadata');
    const sizes = [scratch.size, 16, relief.bytes];
    if (getTerrain) {
      if (!terrain?.buffer || !Number.isSafeInteger(terrain.bytes) || terrain.bytes < 4
        || terrain.bytes > 16 * 1024 * 1024 || terrain.bytes !== terrain.buffer.size || terrain.bytes % 4
        || !Number.isSafeInteger(terrain.version) || terrain.version < 0 || terrain.version > 0xffffffff) {
        throw RangeError('Capture requires complete bounded terrain storage and generation');
      }
      sizes.push(terrain.bytes);
    }
    if (!Number.isSafeInteger(sizes[0]) || sizes[0] <= 0 || sizes[0] > 32 * 1024 * 1024
      || !Number.isSafeInteger(sizes[2]) || sizes[2] < 64 || sizes[2] > 80 * 1024 * 1024 || sizes[2] > relief.buffer.size
      || sizes.some(n => n % 4) || sizes.reduce((a, b) => a + b, 0) > MAX_CAPTURE_BYTES
      || !(uniform.bytes instanceof Uint8Array) || uniform.bytes.length > 65536 || !uniform.bytes.length
      || !Number.isSafeInteger(dynamicOffset) || dynamicOffset < 0 || dynamicOffset + 16 > parameters.size) throw RangeError('Capture byte/offset budget');
    if (graph?.manifest?.recordType !== 'SpecularCompactPixel' || graph.manifest.bytesPerPixel !== 384
      || graph.manifest.primaryWater !== false || !graph.manifest.tileABI) throw Error('Capture requires dry compact Specular ABI');
    if (capturePoint === 'after-specularLighting' && ['specular-lighting.wgsl', 'specular-solar-lighting.wgsl']
      .some(name => typeof graph.files?.[name] !== 'string' || !graph.files[name].length)) throw Error('Solar input source graph required');
    try {
      const files = { prepare: 'specular-prepare.wgsl', expand: 'specular-expand.wgsl',
        ...(capturePoint === 'after-specularLighting' ? { lighting: 'specular-lighting.wgsl', solar: 'specular-solar-lighting.wgsl' } : {}) };
      const sources = {};
      for (const [name, file] of Object.entries(files)) {
        if (typeof graph.files?.[file] !== 'string' || !graph.files[file].length) throw Error('Capture source graph missing ' + file);
        sources[name] = new TextEncoder().encode(graph.files[file]);
        if (sources[name].length > 2 * 1024 * 1024) throw RangeError('Capture source budget');
      }
      const total = sizes.reduce((a, b) => a + b, 0) + uniform.bytes.length
        + Object.values(sources).reduce((n, bytes) => n + bytes.length, 0);
      if (total > MAX_CAPTURE_BYTES - 128 * 1024) throw RangeError('Capture total body/source budget');
      const manifest = JSON.parse(JSON.stringify(graph.manifest));
      for (const size of sizes) pending.buffers.push(device.createBuffer({ label: 'transport-workload-readback', size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      encoder.copyBufferToBuffer(scratch, 0, pending.buffers[0], 0, sizes[0]);
      encoder.copyBufferToBuffer(parameters, dynamicOffset, pending.buffers[1], 0, 16);
      encoder.copyBufferToBuffer(relief.buffer, 0, pending.buffers[2], 0, sizes[2]);
      if (getTerrain) encoder.copyBufferToBuffer(terrain.buffer, 0, pending.buffers[3], 0, sizes[3]);
      pending.encoded = true;
      pending.frame = frame; pending.resize = frame.resize; pending.uniformVersion = uniform.version;
      pending.relief = { buffer: relief.buffer, bytes: relief.bytes, version: relief.version };
      pending.terrain = getTerrain ? { buffer: terrain.buffer, bytes: terrain.bytes, version: terrain.version } : null;
      pending.uniformBytes = uniform.bytes.slice(); pending.manifest = manifest; pending.sources = sources;
      status({ phase: 'encoded', tileIndex, bytes: sizes.reduce((a, b) => a + b, 0) });
      return true;
    } catch (error) { fail(error); throw error; }
  }
  function afterSubmit(frame) {
    const pending = request;
    if (!pending?.encoded || pending.submitted) return;
    const uniform = getUniforms(), relief = getRelief(), terrain = getTerrain?.();
    if (pending.frame !== frame || frame.uniformWrites !== 1 || frame.resize !== pending.resize
      || uniform?.version !== pending.uniformVersion || relief?.buffer !== pending.relief.buffer
      || relief?.version !== pending.relief.version || relief?.bytes !== pending.relief.bytes
      || getTerrain && (terrain?.buffer !== pending.terrain.buffer || terrain?.bytes !== pending.terrain.bytes
        || terrain?.version !== pending.terrain.version)) {
      fail(Error('Capture frame/generation changed before submission: ' + JSON.stringify({
        sameFrame: pending.frame === frame, uniformWrites: frame?.uniformWrites,
        resize: [pending.resize, frame?.resize], uniform: [pending.uniformVersion, uniform?.version],
        sameReliefBuffer: relief?.buffer === pending.relief.buffer,
        relief: [pending.relief.version, relief?.version], bytes: [pending.relief.bytes, relief?.bytes],
        ...(getTerrain ? { terrainBuffer: terrain?.buffer === pending.terrain.buffer,
          terrainVersion: [pending.terrain.version, terrain?.version], terrainBytes: [pending.terrain.bytes, terrain?.bytes] } : {}),
      }))); return;
    }
    clearTimeout(pending.timer);
    pending.submitted = true;
    // The original RHI endFrame has returned successfully, so mapping cannot
    // make these buffers unavailable before their copy commands are submitted.
    const maps = pending.buffers.map(buffer => Promise.resolve().then(() => {
      if (closed || pending.cancelled) throw Error('Capture retired before mapping');
      return buffer.mapAsync(GPUMapMode.READ);
    }));
    mapping = (async () => {
      let timer;
      try {
        const settled = await Promise.race([Promise.allSettled(maps), new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Capture readback timeout')), timeoutMs);
        })]);
        const bad = settled.find(result => result.status === 'rejected');
        if (bad) throw bad.reason;
        if (closed || pending.cancelled || request !== pending) throw Error('Capture retired');
        const [scratch, tile, reliefBytes, terrainBytes] = pending.buffers.map(buffer => new Uint8Array(buffer.getMappedRange()).slice());
        const snapshot = { metadata: { captureSchema: getTerrain ? 2 : 1,
          ...(getTerrain ? { resourceScope: 'atmosphere-body', terrainVersion: pending.terrain.version } : {}),
          ...(capturePoint === 'after-specularLighting' ? { capturePoint } : {}),
          scope: getTerrain ? 'Actual post-Lighting atmosphere body inputs including complete terrain storage; not standalone Solar replay or frame timing'
            : capturePoint === 'after-specularLighting'
            ? 'Actual post-Lighting input to Solar for one submitted mono tile; not standalone Solar replay or frame timing'
            : 'Actual Prepare output for one submitted mono tile; not full-frame timing',
          ownerSession: frame.ownerSession, frameSerial: frame.serial, resizeGeneration: frame.resize, viewWidth: frame.width, viewHeight: frame.height,
          tileIndex: pending.tileIndex, uniformVersion: pending.uniformVersion, reliefVersion: pending.relief.version,
          manifest: pending.manifest }, sections: { scratch, tile, uniforms: pending.uniformBytes, relief: reliefBytes,
          ...pending.sources, ...(getTerrain ? { terrain: terrainBytes } : {}) } };
        request = null; pending.resolve(snapshot); status({ phase: 'complete', tileIndex: pending.tileIndex });
      } catch (error) { if (request === pending) fail(error); }
      finally {
        clearTimeout(timer);
        for (const buffer of pending.buffers) { if (buffer.mapState === 'mapped') buffer.unmap(); buffer.destroy(); }
      }
    })().finally(() => { mapping = null; });
  }
  return Object.freeze({ arm, encode, afterSubmit, abort: reason => fail(reason instanceof Error ? reason : Error(String(reason))),
    get pending() { return !!request; }, get requestedTile() { return request?.tileIndex ?? null; },
    async close() { closed = true; if (request) fail(Error('Capture owner closed')); await mapping; } });
}
