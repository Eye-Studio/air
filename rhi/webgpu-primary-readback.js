/** Opt-in, one-shot diagnostic copies. Never used as a rendering admission certificate. */
(function () {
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
    let closed = false, pending = null, pendingHdr = null;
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
    return Object.freeze({ request, requestHdr, async close() { closed = true; await Promise.allSettled([pending,pendingHdr]); } });
  }
  window.EngineWebGPUPrimaryReadback = Object.freeze({ read, readHdr, create });
})();
