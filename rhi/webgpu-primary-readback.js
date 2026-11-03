/** Opt-in, one-shot diagnostic copies. Never used as a rendering admission certificate. */
(function () {
  const SOURCE_LIMIT = 64 * 1024 * 1024;
  function prepareSourceCopy({ device, encoder, frame, resources }) {
    const names = ['uniform', 'terrain', 'relief'];
    const entries = names.map(name => ({ name, source: resources?.[name] }));
    for (const entry of entries) {
      const { source } = entry;
      if (!source || !Number.isSafeInteger(source.size) || source.size < 4 || source.size % 4
        || !(source.usage & GPUBufferUsage.COPY_SRC)) throw Error('Primary source requires aligned COPY_SRC buffers');
    }
    if (entries[0].source.size !== 496 || frame?.view?.uniforms?.length !== 124)
      throw Error('Primary source FrameUniforms must be 496 bytes');
    frame = { ...frame, view: { ...frame.view, uniforms: Array.from(frame.view.uniforms),
      ...(frame.view.primarySeed ? { primarySeed: { ...frame.view.primarySeed } } : {}) } };
    if (entries.reduce((sum, entry) => sum + entry.source.size, 0) > SOURCE_LIMIT
      || entries.some(entry => entry.source.size > (device.limits?.maxBufferSize ?? SOURCE_LIMIT)))
      throw Error('Primary source exceeds byte budget');
    const buffers = [];
    let validation, scope = false, reading = null, closed = false, destroyed = false;
    function cleanup() {
      if (destroyed) return;
      destroyed = true;
      for (const buffer of buffers) {
        if (buffer.mapState === 'mapped') buffer.unmap();
        buffer.destroy();
      }
    }
    try {
      device.pushErrorScope('validation'); scope = true;
      for (const entry of entries) {
        const buffer = device.createBuffer({ label: 'primary-source-' + entry.name,
          size: entry.source.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        buffers.push(buffer);
        device.queue.writeBuffer(buffer, 0, new Uint8Array(entry.source.size).fill(0xa5));
      }
      for (let i = 0; i < entries.length; i++)
        encoder.copyBufferToBuffer(entries[i].source, 0, buffers[i], 0, entries[i].source.size);
      validation = device.popErrorScope(); scope = false; validation.catch(() => {});
    } catch (error) {
      if (scope) device.popErrorScope().catch(() => {});
      cleanup(); throw error;
    }
    function read() {
      if (reading) return reading;
      if (closed) return Promise.reject(Error('Primary source closed'));
      reading = (async () => {
        let timer;
        try {
          timer = setTimeout(() => {
            closed = true;
            for (const buffer of buffers) if (buffer.mapState === 'pending') buffer.unmap();
          }, 15000);
          const maps = await Promise.allSettled(buffers.map(async buffer => buffer.mapAsync(GPUMapMode.READ)));
          const failed = maps.find(result => result.status === 'rejected');
          if (failed) throw failed.reason;
          if (closed) throw Error('Primary source closed or timed out');
          const error = await validation; if (error) throw Error(error.message);
          const bytes = buffers.map(buffer => new Uint8Array(buffer.getMappedRange()).slice());
          if (bytes.some(value => value.every(byte => byte === 0xa5))) throw Error('Primary source copy remained poisoned');
          const expected = new Uint8Array(new Float32Array(frame.view.uniforms).buffer);
          if (bytes[0].some((byte, i) => byte !== expected[i])) throw Error('Primary source submitted uniform mismatch');
          return { ...frame, scope: 'Exact submitted mono uniform/terrain/relief buffers; allocated tails retained; not a complete scene replay',
            resources: Object.fromEntries(names.map((name, i) => [name, bytes[i]])) };
        } finally { clearTimeout(timer); cleanup(); }
      })();
      reading.catch(() => {}); return reading;
    }
    async function close() {
      closed = true;
      if (reading) {
        for (const buffer of buffers) if (buffer.mapState === 'pending') buffer.unmap();
        await Promise.allSettled([reading]);
      } else cleanup();
    }
    return Object.freeze({ read, close });
  }
  async function packSource(result) {
    const names = ['uniform', 'terrain', 'relief'];
    if (names.some(name => Object.prototype.toString.call(result.resources?.[name]) !== '[object Uint8Array]'
      || result.resources[name].length < 4 || result.resources[name].length % 4)
      || names.reduce((sum, name) => sum + result.resources[name].length, 0) > SOURCE_LIMIT)
      throw Error('Primary source packet resource budget');
    // Own all bytes before asynchronous hashing so callers cannot alter the packet.
    const sections = names.map(name => ({ name, bytes: new Uint8Array(result.resources[name]) }));
    const { resources, ...metadata } = result;
    const ownedMetadata = JSON.parse(JSON.stringify(metadata));
    // JSON loses -0, while the raw f32 uniform contract preserves its sign bit.
    ownedMetadata.uniformNegativeZeroWords = result.view.uniforms.flatMap((value, i) => Object.is(value, -0) ? [i] : []);
    let offset = 0;
    const descriptors = [];
    for (const section of sections) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', section.bytes));
      descriptors.push({ name: section.name, offset, size: section.bytes.byteLength,
        sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') });
      offset += section.bytes.byteLength;
    }
    const header = new TextEncoder().encode(JSON.stringify({ ...ownedMetadata, sections: descriptors }));
    if (offset > SOURCE_LIMIT || header.length > 256 * 1024) throw Error('Primary source packet exceeds budget');
    const prefix = new Uint8Array(12); prefix.set(new TextEncoder().encode('AIRPRI01'));
    new DataView(prefix.buffer).setUint32(8, header.length, true);
    return new Blob([prefix, header, ...sections.map(section => section.bytes)], { type: 'application/octet-stream' });
  }
  async function read({ device, hit0, hit1, hit2, width, height }) {
    const api = window.EnginePrimaryHitStats;
    const layout = api.getLayout(width, height, { includeColor: !!hit1 });
    const buffers = [];
    try {
      const copies = [[hit0, layout.hit0.bytesPerRow, layout.hit0.byteLength],
        [hit2, layout.hit2.bytesPerRow, layout.hit2.byteLength]];
      if (hit1) copies.push([hit1, layout.hit1.bytesPerRow, layout.hit1.byteLength]);
      const encoder = device.createCommandEncoder({ label: 'primary-hit-diagnostic-copy' });
      for (const [texture, bytesPerRow, size] of copies) {
        const buffer = device.createBuffer({ label: 'primary-hit-diagnostic-readback', size,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        buffers.push(buffer);
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow, rowsPerImage: height }, [width, height]);
      }
      device.queue.submit([encoder.finish()]);
      // Even one failed map must not destroy a sibling whose mapping is pending.
      const maps = await Promise.allSettled(buffers.map(async buffer => buffer.mapAsync(GPUMapMode.READ)));
      const failed = maps.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      return api.analyze({ width, height, hit0: buffers[0].getMappedRange(), hit2: buffers[1].getMappedRange(),
        ...(hit1 ? { hit1: buffers[2].getMappedRange() } : {}) });
    } finally {
      for (const buffer of buffers) {
        if (buffer.mapState === 'mapped') buffer.unmap();
        buffer.destroy();
      }
    }
  }
  async function readHdr({device,texture,width,height,format}) {
    if(format!=='rgba16float')throw Error('Scene HDR requires rgba16float');
    const layout=window.EnginePrimaryHitStats.getLayout(width,height).hit2;
    const buffer=device.createBuffer({label:'scene-hdr-diagnostic-readback',size:layout.byteLength,
      usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    let validation=null,scope=false;
    try{
      device.pushErrorScope('validation');scope=true;
      device.queue.writeBuffer(buffer,0,new Uint8Array(layout.byteLength).fill(0xa5));
      const encoder=device.createCommandEncoder({label:'scene-hdr-diagnostic-copy'});
      encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:layout.bytesPerRow,rowsPerImage:height},[width,height]);
      device.queue.submit([encoder.finish()]);
      validation=device.popErrorScope();scope=false;
      // Mapping may settle later than a lost-device error scope.
      validation.catch(()=>{});
      await buffer.mapAsync(GPUMapMode.READ);
      const error=await validation;if(error)throw Error(error.message);
      const bytes=new Uint8Array(buffer.getMappedRange()).slice();
      if(bytes.every(value=>value===0xa5))throw Error('Scene HDR readback remained poisoned');
      return {width,height,bytesPerRow:layout.bytesPerRow,format,bytes};
    }finally{
      try{if(scope)await device.popErrorScope();else if(validation)await Promise.allSettled([validation]);}
      finally{if(buffer.mapState==='mapped')buffer.unmap();buffer.destroy();}
    }
  }
  function create({ device, targets, getFrame, isClosed }) {
    let closed = false, pending = null, pendingHdr = null, sourceRequest = null;
    function requestSource() {
      if (closed || isClosed()) return Promise.reject(Error('Primary source owner closed'));
      if (sourceRequest) return sourceRequest.promise;
      let resolve, reject;
      const promise = new Promise((a, b) => { resolve = a; reject = b; });
      sourceRequest = { promise, resolve, reject, copy: null, encoder: null };
      return promise;
    }
    function encodeSource(encoder, frame, resources) {
      const request = sourceRequest;
      if (!request || request.copy || !frame) return;
      try {
        request.copy = prepareSourceCopy({ device, encoder, frame, resources }); request.encoder = encoder;
      } catch (error) { sourceRequest = null; request.reject(error); }
    }
    function afterSourceSubmit(encoder) {
      const request = sourceRequest;
      if (!request?.copy || request.encoder !== encoder) return;
      request.copy.read().then(result => {
        if (closed || isClosed()) throw Error('Primary source owner closed');
        request.resolve(result);
      }).catch(request.reject).finally(() => { if (sourceRequest === request) sourceRequest = null; });
    }
    function abortSource(encoder, error) {
      const request = sourceRequest;
      if (!request?.copy || request.encoder !== encoder) return;
      sourceRequest = null; request.copy.close(); request.reject(error);
    }
    function request() {
      if (closed || isClosed()) return Promise.reject(Error('Primary hit diagnostic owner closed'));
      if (pending) return pending;
      const frame = getFrame();
      if (!frame) return Promise.reject(Error('No submitted full-target mono primary frame'));
      const source = targets.getPrimaryReadbackTextures();
      if (frame.generation !== source.generation || frame.width !== source.width || frame.height !== source.height) {
        return Promise.reject(Error('Primary hit target generation changed'));
      }
      const run = read({ device, ...source }).then(stats => {
        if (closed || isClosed()) throw Error('Primary hit diagnostic owner closed');
        return { scope: 'one submitted full-target mono frame; not a work-admission certificate', ...frame, stats };
      });
      const settled = run.finally(() => { if (pending === settled) pending = null; });
      pending = settled;
      return settled;
    }
    function requestHdr(){
      if(closed||isClosed())return Promise.reject(Error('Scene HDR diagnostic owner closed'));
      if(pendingHdr)return pendingHdr;
      const frame=getFrame();if(!frame)return Promise.reject(Error('No submitted full-target mono HDR frame'));
      const source=targets.getSceneReadbackTexture();
      if(frame.generation!==source.generation||frame.width!==source.width||frame.height!==source.height)
        return Promise.reject(Error('Scene HDR target generation changed'));
      const run=readHdr({device,...source}).then(data=>{
        if(closed||isClosed())throw Error('Scene HDR diagnostic owner closed');
        return {...frame,...data,scope:'One submitted mono scene rgba16float target before postprocessing. Not a same-frame pair, transport-only radiance or FPS.'};
      });
      const settled=run.finally(()=>{if(pendingHdr===settled)pendingHdr=null;});pendingHdr=settled;return settled;
    }
    return Object.freeze({ request, requestHdr, requestSource, encodeSource, afterSourceSubmit, abortSource,
      async close() {
        closed = true;
        const request = sourceRequest; sourceRequest = null;
        if (request) request.reject(Error('Primary source owner closed'));
        await Promise.allSettled([pending, pendingHdr, request?.copy?.close()]);
      } });
  }
  window.EngineWebGPUPrimaryReadback = Object.freeze({ read, readHdr, create, prepareSourceCopy, packSource });
})();
