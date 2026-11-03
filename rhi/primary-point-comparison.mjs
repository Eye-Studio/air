/** One-shot same-encoder diagnostic. The canonical fallback remains in the
 * production GBuffer afterward. This owner never admits rendering work. */
export function createPrimaryPointComparison(device, { analyze } = {}) {
  if (typeof analyze !== 'function') throw TypeError('Primary pair analyzer required');
  let active = null, closed = false, closing = null, state = 'idle', error = null, result = null;
  const jobs = new Set();
  function validateView(width, height) {
    if (closed) throw Error('Primary comparison closed');
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || width * height > 524288)
      throw RangeError('Primary comparison requires bounded full-target mono view');
    const rows = [16, 8, 8, 8, 16].map(bytes => Math.ceil(width * bytes / 256) * 256);
    const sizes = rows.map(row => row * height);
    if (sizes.reduce((sum, size) => sum + size * 2, 0) > 64 * 1024 * 1024
        || sizes.some(size => size > (device.limits?.maxBufferSize ?? 268435456)))
      throw RangeError('Primary comparison readback budget');
    return { rows, sizes };
  }
  function cleanup(record) {
    for (const buffer of record.buffers) {
      if (buffer.mapState === 'mapped' || buffer.mapState === 'pending') buffer.unmap();
      buffer.destroy();
    }
    if (active === record) active = null;
  }
  function fail(record, failure) {
    if (record.settled) return;
    record.settled = true; error = String(failure?.message ?? failure);
    state = closed ? 'closed' : 'error'; record.reject(failure);
  }
  function request() {
    if (closed) return Promise.reject(Error('Primary comparison closed'));
    if (active) return active.promise;
    const record = { buffers: [], copies: [], encoded: false, submitted: false, settled: false };
    record.promise = new Promise((resolve, reject) => Object.assign(record, { resolve, reject }));
    record.promise.catch(() => {});
    active = record; state = 'requested'; error = null; result = null;
    return record.promise;
  }
  function encode({ encoder, textures, seedTexture, encodeCanonical, metadata = {} }) {
    const record = active;
    if (!record || record.encoded || record.submitted || closed) return false;
    let scoped = false;
    try {
      const { width, height } = textures;
      const { rows, sizes } = validateView(width, height);
      if (!seedTexture || typeof encodeCanonical !== 'function') throw TypeError('Primary comparison canonical callback required');
      const sources = [textures.hit0, textures.hit1, textures.hit2, textures.hit3, seedTexture];
      if (sources.some(texture => !texture?.createView)) throw TypeError('Primary comparison texture contract');
      record.width = width; record.height = height;
      record.metadata = Object.freeze({ ...metadata });
      const formats = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba32float'];
      record.rows = rows;
      device.pushErrorScope('validation'); scoped = true;
      for (let side = 0; side < 2; side++) for (let plane = 0; plane < 5; plane++) {
        const buffer = device.createBuffer({ label: 'primary-pair-' + side + '-' + plane,
          size: sizes[plane], usage: 1 | 8 }); // MAP_READ | COPY_DST
        record.buffers.push(buffer);
        const poison = new Uint32Array(sizes[plane] / 4);
        poison.fill(formats[plane] === 'rgba32float' ? 0x7fc00000 : 0x7e007e00);
        device.queue.writeBuffer(buffer, 0, poison);
        record.copies.push({ buffer, plane, side });
      }
      record.encoded = true;
      const copy = side => {
        for (const item of record.copies.filter(item => item.side === side))
          encoder.copyTextureToBuffer({ texture: sources[item.plane] },
            { buffer: item.buffer, bytesPerRow: record.rows[item.plane], rowsPerImage: height }, [width, height]);
      };
      copy(0);
      // Independent output poison detects a missing canonical dispatch, rather
      // than accepting two copies of the unchanged candidate as exact agreement.
      for (const texture of sources.slice(0, 4)) {
        const pass = encoder.beginRenderPass({ label: 'primary-pair-poison', colorAttachments: [{
          view: texture.createView(), loadOp: 'clear', storeOp: 'store',
          clearValue: { r: -65504, g: -65504, b: -65504, a: -65504 },
        }] }); pass.end();
      }
      const clear = encoder.beginRenderPass({ label: 'primary-pair-unknown', colorAttachments: [{
        view: seedTexture.createView(), loadOp: 'clear', storeOp: 'store',
        clearValue: { r: 0, g: 0, b: 0, a: -1 },
      }] }); clear.end();
      encodeCanonical();
      copy(1); state = 'encoded'; return true;
    } catch (failure) {
      fail(record, failure);
      // Once encoding starts, caller must discard the encoder before abort().
      if (!record.encoded) cleanup(record);
      throw failure;
    } finally {
      if (scoped) {
        record.validation = Promise.resolve(device.popErrorScope());
        jobs.add(record.validation);
        record.validation.finally(() => jobs.delete(record.validation)).catch(() => {});
        record.validation.catch(() => {});
      }
    }
  }
  function submitted() {
    const record = active;
    if (!record?.encoded || record.submitted) return;
    record.submitted = true; state = 'mapping';
    const job = (async () => {
      let timer;
      try {
        timer = setTimeout(() => {
          for (const buffer of record.buffers)
            if (buffer.mapState === 'pending' || buffer.mapState === 'mapped') buffer.unmap();
        }, 15000);
        const mapped = await Promise.allSettled(record.buffers.map(buffer =>
          Promise.resolve().then(() => buffer.mapAsync(1))));
        clearTimeout(timer); timer = null;
        const validation = await record.validation;
        const rejected = mapped.find(item => item.status === 'rejected');
        if (rejected) throw rejected.reason;
        if (validation) throw Error('Primary comparison validation: ' + String(validation.message ?? validation));
        if (closed) throw Error('Primary comparison closed');
        const bytes = record.buffers.map(buffer => new Uint8Array(buffer.getMappedRange().slice(0)));
        const unknown = new DataView(bytes[9].buffer, bytes[9].byteOffset, bytes[9].byteLength);
        for (let y = 0; y < record.height; y++) for (let x = 0; x < record.width; x++) {
          const at = y * record.rows[4] + x * 16;
          if ([0, 4, 8].some(offset => unknown.getFloat32(at + offset, true) !== 0)
              || unknown.getFloat32(at + 12, true) !== -1)
            throw Error('Canonical comparison seed was not cleared to UNKNOWN');
        }
        const metrics = analyze({ width: record.width, height: record.height,
          planes: record.rows.slice(0, 4).map((bytesPerRow, i) => ({
            format: i === 0 ? 'rgba32float' : 'rgba16float', bytesPerRow,
            candidate: bytes[i], canonical: bytes[i + 5],
          })), seed: { bytesPerRow: record.rows[4], data: bytes[4] } });
        if (metrics?.then) { Promise.resolve(metrics).catch(() => {}); throw TypeError('Synchronous pair analyzer required'); }
        result = Object.freeze({ scope: 'Same-encoder seeded vs UNKNOWN canonical fallback primary GBuffer only; not final HDR, FPS or independent original-pipeline proof',
          metadata: record.metadata, canonicalUnknownPixels: record.width * record.height, metrics });
        record.settled = true; state = 'complete'; record.resolve(result);
      } catch (failure) { fail(record, failure); }
      finally { if (timer) clearTimeout(timer); cleanup(record); }
    })();
    jobs.add(job); job.finally(() => jobs.delete(job)).catch(() => {});
  }
  function abort(failure = Error('Primary comparison encoder discarded')) {
    if (!active || active.submitted) return;
    fail(active, failure); cleanup(active);
  }
  function close() {
    if (closing) return closing;
    closed = true; state = 'closed';
    if (active && !active.submitted) abort(Error('Primary comparison closed'));
    closing = Promise.allSettled([...jobs]).then(() => undefined);
    return closing;
  }
  return Object.freeze({ request, validateView, encode, submitted, abort, close,
    status: () => ({ state, pending: !!active, error, result }) });
}
