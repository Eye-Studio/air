/** Opt-in, one-shot diagnostic copies. Never used as a rendering admission certificate. */
(function () {
  const STRAT_COLS = 16;
  const STRAT_ROWS = 8;
  const STRAT_MAX = STRAT_COLS * STRAT_ROWS;
  const PIXEL_ROW_BYTES = 256;
  const OUTPUT_BYTE_BUDGET = 64 * 1024;

  function stratifiedCoords(width, height, cols = STRAT_COLS, rows = STRAT_ROWS) {
    if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
      throw new RangeError('Stratified primary-hit sample requires positive safe integer dimensions');
    }
    if (!Number.isSafeInteger(cols) || cols <= 0 || cols > 64 || !Number.isSafeInteger(rows) || rows <= 0 || rows > 64) {
      throw new RangeError('Stratified grid must be 1..64 in each axis');
    }
    const count = cols * rows;
    if (count > STRAT_MAX) throw new RangeError('Stratified grid exceeds bounded sample budget');
    const coords = [];
    for (let row = 0; row < rows; row++) {
      const y = Math.min(height - 1, Math.max(0, Math.floor(((row + 0.5) * height) / rows)));
      for (let col = 0; col < cols; col++) {
        const x = Math.min(width - 1, Math.max(0, Math.floor(((col + 0.5) * width) / cols)));
        coords.push({ x, y, col, row });
      }
    }
    return Object.freeze(coords);
  }

  function analyzeStratifiedRaw({ coords, hit0Bytes, hit2Bytes }) {
    const samples = [];
    for (const [index, { x, y, col, row }] of coords.entries()) {
      const hit0Offset = index * PIXEL_ROW_BYTES;
      const hit2Offset = index * PIXEL_ROW_BYTES;
      const hit0Words = [
        hit0Bytes[hit0Offset] | hit0Bytes[hit0Offset + 1] << 8 | hit0Bytes[hit0Offset + 2] << 16 | hit0Bytes[hit0Offset + 3] << 24,
        hit0Bytes[hit0Offset + 4] | hit0Bytes[hit0Offset + 5] << 8 | hit0Bytes[hit0Offset + 6] << 16 | hit0Bytes[hit0Offset + 7] << 24,
        hit0Bytes[hit0Offset + 8] | hit0Bytes[hit0Offset + 9] << 8 | hit0Bytes[hit0Offset + 10] << 16 | hit0Bytes[hit0Offset + 11] << 24,
        hit0Bytes[hit0Offset + 12] | hit0Bytes[hit0Offset + 13] << 8 | hit0Bytes[hit0Offset + 14] << 16 | hit0Bytes[hit0Offset + 15] << 24,
      ];
      const flags = hit2Bytes[hit2Offset + 4] | hit2Bytes[hit2Offset + 5] << 8;
      samples.push({ x, y, col, row, hit0Words: Object.freeze(hit0Words), flags });
    }
    return Object.freeze({
      grid: Object.freeze({ cols: STRAT_COLS, rows: STRAT_ROWS }),
      count: samples.length,
      scope: 'cell-center stratified subset of the submitted mono primary view; not full-frame coverage or admission',
      samples: Object.freeze(samples),
    });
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

  async function readStratified({ device, hit0, hit2, width, height, coords }) {
    const sampleCount = coords.length;
    const hit0Bytes = PIXEL_ROW_BYTES * sampleCount;
    const hit2Bytes = PIXEL_ROW_BYTES * sampleCount;
    if (hit0Bytes + hit2Bytes > OUTPUT_BYTE_BUDGET) throw new RangeError('Stratified readback exceeds output byte budget');
    const hit0Buffer = device.createBuffer({ label: 'primary-hit-stratified-hit0', size: hit0Bytes,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const hit2Buffer = device.createBuffer({ label: 'primary-hit-stratified-hit2', size: hit2Bytes,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      const encoder = device.createCommandEncoder({ label: 'primary-hit-stratified-copy' });
      coords.forEach(({ x, y }, index) => {
        const origin = { x, y, z: 0 };
        const hit0Dst = { buffer: hit0Buffer, offset: index * PIXEL_ROW_BYTES, bytesPerRow: PIXEL_ROW_BYTES, rowsPerImage: 1 };
        const hit2Dst = { buffer: hit2Buffer, offset: index * PIXEL_ROW_BYTES, bytesPerRow: PIXEL_ROW_BYTES, rowsPerImage: 1 };
        encoder.copyTextureToBuffer({ texture: hit0, origin }, hit0Dst, { width: 1, height: 1 });
        encoder.copyTextureToBuffer({ texture: hit2, origin }, hit2Dst, { width: 1, height: 1 });
      });
      device.queue.submit([encoder.finish()]);
      await Promise.all([hit0Buffer.mapAsync(GPUMapMode.READ), hit2Buffer.mapAsync(GPUMapMode.READ)]);
      return analyzeStratifiedRaw({
        coords,
        hit0Bytes: new Uint8Array(hit0Buffer.getMappedRange()),
        hit2Bytes: new Uint8Array(hit2Buffer.getMappedRange()),
      });
    } finally {
      if (hit0Buffer.mapState === 'mapped') hit0Buffer.unmap();
      if (hit2Buffer.mapState === 'mapped') hit2Buffer.unmap();
      hit0Buffer.destroy();
      hit2Buffer.destroy();
    }
  }

  function profileMatches(frameProfile, activeProfile) {
    return frameProfile && activeProfile
      && frameProfile.current === activeProfile.current
      && frameProfile.requested === activeProfile.requested
      && frameProfile.state === activeProfile.state;
  }

  function create({ device, targets, getFrame, getSchemaProfile, rocketStratifiedSample = false, isClosed }) {
    if (typeof rocketStratifiedSample !== 'boolean') throw new TypeError('rocketStratifiedSample must be boolean');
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
      const activeProfile = getSchemaProfile?.() ?? null;
      if (rocketStratifiedSample) {
        if (!frame.reliefProfile || !activeProfile) {
          return Promise.reject(Error('Rocket primary-hit probe requires active relief schema profile'));
        }
        if (!profileMatches(frame.reliefProfile, activeProfile)) {
          return Promise.reject(Error('Relief schema/profile changed since submitted frame'));
        }
        if (activeProfile.state !== 'ready') {
          return Promise.reject(Error('Relief schema/profile is not ready'));
        }
      }
      const coords = rocketStratifiedSample
        ? stratifiedCoords(source.width, source.height) : null;
      const run = (rocketStratifiedSample
        ? readStratified({ device, hit0: source.hit0, hit2: source.hit2, width: source.width, height: source.height, coords })
        : read({ device, ...source })
      ).then(payload => {
        if (closed || isClosed()) throw Error('Primary hit diagnostic owner closed');
        const report = {
          scope: rocketStratifiedSample
            ? 'one submitted full-target mono frame; stratified raw hit0/flags diagnostic only'
            : 'one submitted full-target mono frame; not a work-admission certificate',
          mode: rocketStratifiedSample ? 'rocket-stratified-raw' : 'full-coverage',
          ...frame,
          ...(rocketStratifiedSample ? { stratified: payload } : { stats: payload }),
        };
        const encoded = JSON.stringify(report);
        if (encoded.length > OUTPUT_BYTE_BUDGET) throw new RangeError('Primary hit diagnostic report exceeds 64 KiB');
        return report;
      });
      const settled = run.finally(() => { if (pending === settled) pending = null; });
      pending = settled;
      return settled;
    }
    return Object.freeze({ request, async close() { closed = true; await Promise.allSettled([pending]); } });
  }
  window.EngineWebGPUPrimaryReadback = Object.freeze({ read, readStratified, stratifiedCoords, create, STRAT_COLS, STRAT_ROWS });
})();
