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
  function create({ device, targets, getFrame, isClosed }) {
    let closed = false, pending = null;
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
    return Object.freeze({ request, async close() { closed = true; await Promise.allSettled([pending]); } });
  }
  window.EngineWebGPUPrimaryReadback = Object.freeze({ read, create });
})();
