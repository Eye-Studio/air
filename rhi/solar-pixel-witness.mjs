const HARD_LIMIT = 64 * 1024 * 1024;
const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
function sourceSize(buffer, copySource) {
  if (!buffer || !integer(buffer.size, 4) || buffer.size % 4 || !integer(buffer.usage)
    || !(buffer.usage & copySource)) throw TypeError('Witness requires aligned COPY_SRC GPU buffers');
  return buffer.size;
}

/** One-use diagnostic: x/y are VIEW-LOCAL pixels, not DOM/screenshot pixels.
 * observer runs outside the Lighting pass, before Solar/scratch reuse. Caller
 * submits the encoder before read(); this owner NEVER submits. Caller MUST drain
 * submitted work or discard an unsubmitted encoder before dispose(). Mapping
 * disposal cancels/drains both arms and resource reads before owned destruction.
 * Resource buffers must be the same immutable scene/uniform cohort for BOTH
 * arms. This captures raw inputs, not a full Solar texture/resource snapshot.
 */
export function createSolarPixelWitness({ device, x, y, resources, maxBytes = HARD_LIMIT } = {}) {
  if (!integer(x) || !integer(y) || x > 0xffffffff || y > 0xffffffff) throw RangeError('Witness integer pixel');
  if (!integer(maxBytes, 1) || maxBytes > HARD_LIMIT) throw RangeError('Witness byte budget');
  if (!device || typeof device.createBuffer !== 'function' || typeof device.queue?.writeBuffer !== 'function') {
    throw TypeError('Witness GPU device required');
  }
  const sourceUsage = GPUBufferUsage.COPY_SRC;
  const names = ['uniform', 'terrain', 'relief'];
  const sources = names.map(name => ({ name, buffer: resources?.[name] }));
  for (const source of sources) source.size = sourceSize(source.buffer, sourceUsage);
  if (sources[0].size !== 496) throw RangeError('Witness FrameUniforms must be 496 bytes');
  const sizes = [384, 384, ...sources.map(source => source.size)];
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (!Number.isSafeInteger(total) || total > maxBytes || sizes.some(size => size > (device.limits?.maxBufferSize ?? HARD_LIMIT))) {
    throw RangeError('Witness buffer/device budget');
  }
  const buffers = [], matched = new Map();
  let closed = false, destroyed = false, started = false, resourceCopy = false, failure = null, failed = false;
  let reading = null, disposal = null;
  let observedEncoder = null;
  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    for (const buffer of buffers) {
      if (buffer.mapState === 'mapped' || buffer.mapState === 'pending') buffer.unmap();
      buffer.destroy();
    }
  }
  try {
    for (let i = 0; i < sizes.length; i++) {
      const buffer = device.createBuffer({ label: 'solar-pixel-witness-' + (i < 2 ? ['baseline', 'candidate'][i] : sources[i - 2].name),
        size: sizes[i], usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      buffers.push(buffer);
      // Independent of the observed encoder: omitted encoders/copies retain poison.
      device.queue.writeBuffer(buffer, 0, new Uint8Array(sizes[i]).fill(0xa5));
    }
  } catch (error) { cleanup(); throw error; }
  function observer(arm, encoder, meta) {
    if (closed || started || destroyed) throw Error('Solar pixel witness closed/consumed');
    if (failed) throw failure;
    try {
      if (arm !== 'baseline' && arm !== 'candidate') throw TypeError('Witness arm must be baseline/candidate');
      if (meta?.stageId !== 'specularLighting') return false;
      const { tile, plan, tileIndex, recordStride, scratch } = meta;
      if (!tile || !plan || recordStride !== 384 || plan.recordStride !== 384
        || !integer(tileIndex) || plan.tiles?.[tileIndex] !== tile
        || ![tile.x, tile.y, tile.width, tile.height, tile.dynamicOffset, plan.width, plan.height, plan.offsetX].every(n => integer(n))
        || !tile.width || !tile.height || tile.x + tile.width > plan.width || tile.y + tile.height > plan.height) {
        throw TypeError('Witness actual compact tile/plan required');
      }
      if (x < tile.x || x >= tile.x + tile.width || y < tile.y || y >= tile.y + tile.height) return false;
      if (matched.has(arm)) throw Error('Duplicate Solar pixel witness arm');
      if (typeof encoder?.copyBufferToBuffer !== 'function') throw TypeError('Witness copy encoder required');
      if (observedEncoder && observedEncoder !== encoder) throw Error('Witness arms require the same encoder');
      const index = (y - tile.y) * tile.width + x - tile.x, offset = index * 384;
      if (!integer(offset) || offset + 384 > sourceSize(scratch, sourceUsage)) throw RangeError('Witness scratch record bounds');
      const other = matched.values().next().value;
      const tileCopy = Object.freeze({ x: tile.x, y: tile.y, width: tile.width, height: tile.height,
        dynamicOffset: tile.dynamicOffset, tileIndex, viewWidth: plan.width, viewHeight: plan.height, viewOffsetX: plan.offsetX,
        recordIndex: index, offsetBytes: offset, recordStride });
      if (other && Object.keys(tileCopy).some(key => tileCopy[key] !== other.tile[key])) throw Error('Witness arms changed tile/view');
      observedEncoder = encoder;
      encoder.copyBufferToBuffer(scratch, offset, buffers[arm === 'baseline' ? 0 : 1], 0, 384);
      if (!resourceCopy) {
        for (let i = 0; i < sources.length; i++) encoder.copyBufferToBuffer(sources[i].buffer, 0, buffers[i + 2], 0, sources[i].size);
        resourceCopy = true;
      }
      matched.set(arm, { tile: tileCopy }); return true;
    } catch (error) { failure = error; failed = true; throw error; }
  }
  function read() {
    if (closed || destroyed) return Promise.reject(Error('Solar pixel witness disposed/consumed'));
    if (reading) return reading;
    started = true;
    reading = (async () => {
      let timer = null, timedOut = false;
      try {
        const maps = buffers.map(buffer => Promise.resolve().then(() => {
          if (closed) throw Error('Solar pixel witness disposed');
          return buffer.mapAsync(GPUMapMode.READ);
        }));
        timer = setTimeout(() => {
          timedOut = true;
          for (const buffer of buffers) if (buffer.mapState === 'pending' || buffer.mapState === 'mapped') buffer.unmap();
        }, 15000);
        const results = await Promise.allSettled(maps);
        clearTimeout(timer); timer = null;
        if (timedOut) throw Error('Solar pixel witness map timeout');
        const rejected = results.find(result => result.status === 'rejected');
        if (rejected) throw rejected.reason;
        if (closed) throw Error('Solar pixel witness disposed');
        if (failed) throw failure;
        if (matched.size !== 2 || !resourceCopy) throw Error('Missing Solar pixel witness arm');
        const bytes = buffers.map(buffer => new Uint8Array(buffer.getMappedRange().slice(0)));
        if (bytes.some(value => value.every(byte => byte === 0xa5))) throw Error('Unwritten Solar pixel witness readback');
        const arms = Object.freeze(Object.fromEntries(['baseline', 'candidate'].map((arm, i) => {
          const tile = matched.get(arm).tile;
          return [arm, Object.freeze({ record: bytes[i], tile, tileIndex: tile.tileIndex,
            recordStride: 384, offset: tile.offsetBytes })];
        })));
        return Object.freeze({ x, y, arms,
          resources: Object.freeze(Object.fromEntries(names.map((name, i) => [name, bytes[i + 2]]))) });
      } finally { if (timer !== null) clearTimeout(timer); cleanup(); }
    })();
    reading.catch(() => {}); return reading;
  }
  function dispose() {
    if (disposal) return disposal;
    closed = true;
    if (reading) {
      for (const buffer of buffers) if (buffer.mapState === 'pending' || buffer.mapState === 'mapped') buffer.unmap();
      disposal = reading.then(() => undefined, () => undefined);
    } else { cleanup(); disposal = Promise.resolve(); }
    return disposal;
  }
  return Object.freeze({ observer, read, dispose });
}
