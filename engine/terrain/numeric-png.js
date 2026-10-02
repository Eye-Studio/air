(function () {
  'use strict';

  /**
   * Portable numeric PNG decoder for 256x256 RGB8/RGBA8 terrain tiles.
   * No DOM, canvas, colour-management, gamma, workers, network, or GPU.
   * Inflate/Adler32 are delegated to an injected inflater (default: DecompressionStream).
   */

  const TILE = 256;
  const MAX_BYTES = 1024 * 1024;
  const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const KNOWN_CRITICAL = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND']);

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes, start, end) {
    let crc = 0xffffffff;
    for (let i = start; i < end; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function readU32(bytes, offset) {
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16)
      | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  }

  function chunkType(bytes, offset) {
    return String.fromCharCode(
      bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]
    );
  }

  function isCriticalType(type) {
    return (type.charCodeAt(0) & 0x20) === 0;
  }

  function abortError(message) {
    const error = new Error(message || 'numeric png decode aborted');
    error.name = 'AbortError';
    return error;
  }

  function throwIfAborted(signal) {
    if (signal && signal.aborted) throw abortError();
  }

  function asUint8(bytes) {
    if (bytes instanceof Uint8Array) return bytes;
    if (ArrayBuffer.isView(bytes)) {
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    try {
      const size = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get.call(bytes);
      return new Uint8Array(bytes, 0, size);
    } catch { /* Not an ArrayBuffer, including across realms. */ }
    throw new TypeError('bytes must be a Uint8Array or ArrayBuffer view');
  }

  function fail(reason) {
    const error = new Error(`numeric png: ${reason}`);
    error.code = 'INVALID_PNG';
    error.reason = reason;
    return error;
  }

  function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  }

  /**
   * Default zlib inflate via DecompressionStream('deflate').
   * Bounded streaming read; cancels on oversize or abort. Adler32 is stream-owned.
   */
  async function defaultInflate(compressed, { maxBytes, signal } = {}) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('numeric png: DecompressionStream unavailable');
    }
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
      throw new RangeError('numeric png: invalid maxBytes');
    }
    throwIfAborted(signal);

    const input = asUint8(compressed);
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();
    let removeAbort = null;

    const cancelStreams = () => {
      writer.abort().catch(() => {});
      reader.cancel().catch(() => {});
    };

    if (signal) {
      const onAbort = () => cancelStreams();
      signal.addEventListener('abort', onAbort, { once: true });
      removeAbort = () => signal.removeEventListener('abort', onAbort);
    }

    const out = new Uint8Array(maxBytes);
    let offset = 0;

    const readAll = (async () => {
      for (;;) {
        throwIfAborted(signal);
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (offset + value.byteLength > maxBytes) {
          cancelStreams();
          throw new RangeError('numeric png: inflated output exceeds maxBytes');
        }
        out.set(value, offset);
        offset += value.byteLength;
      }
    })();

    try {
      // Read concurrently with write/close to avoid TransformStream backpressure deadlock.
      throwIfAborted(signal);
      const writeAll = (async () => {
        await writer.write(input);
        throwIfAborted(signal);
        await writer.close();
      })();
      await Promise.all([writeAll, readAll]);
      throwIfAborted(signal);
      return out.slice(0, offset);
    } catch (err) {
      cancelStreams();
      if (signal && signal.aborted) throw abortError();
      throw err;
    } finally {
      if (removeAbort) removeAbort();
      try { reader.releaseLock(); } catch { /* Pending host cancellation retains its lock until terminal. */ }
      try { writer.releaseLock(); } catch { /* Pending host cancellation retains its lock until terminal. */ }
    }
  }

  function unfilter(raw, width, height, channels) {
    const stride = width * channels + 1;
    const expected = stride * height;
    if (raw.length !== expected) throw fail('wrong-decoded-size');

    const out = new Uint8Array(width * height * channels);
    const prev = new Uint8Array(width * channels);
    const cur = new Uint8Array(width * channels);

    for (let row = 0; row < height; row++) {
      const rowOff = row * stride;
      const filter = raw[rowOff];
      if (filter > 4) throw fail(`bad-png-filter-${filter}`);
      for (let i = 0; i < width * channels; i++) {
        const x = raw[rowOff + 1 + i];
        const a = i >= channels ? cur[i - channels] : 0;
        const b = prev[i];
        const c = i >= channels ? prev[i - channels] : 0;
        let val;
        if (filter === 0) val = x;
        else if (filter === 1) val = (x + a) & 255;
        else if (filter === 2) val = (x + b) & 255;
        else if (filter === 3) val = (x + ((a + b) >> 1)) & 255;
        else val = (x + paeth(a, b, c)) & 255;
        cur[i] = val;
      }
      out.set(cur, row * width * channels);
      prev.set(cur);
    }
    return out;
  }

  /**
   * @param {Uint8Array|ArrayBufferView|ArrayBuffer} bytes encoded PNG
   * @param {{ inflate?: Function, signal?: AbortSignal }} [opts]
   * @returns {Promise<{width:number,height:number,channels:number,data:Uint8Array}>}
   */
  async function decode(bytes, opts = {}) {
    const signal = opts && opts.signal;
    const inflate = (opts && opts.inflate) || defaultInflate;
    throwIfAborted(signal);

    const buf = asUint8(bytes);
    if (buf.byteLength > MAX_BYTES) throw fail('encoded-too-large');
    if (buf.byteLength < 8 + 12 + 13 + 12) throw fail('too-short');

    for (let i = 0; i < 8; i++) {
      if (buf[i] !== SIGNATURE[i]) throw fail('bad-signature');
    }

    let offset = 8;
    let channels = 0;
    let sawIhdr = false;
    let idatPhase = 'before'; // before | during | after
    const idatParts = [];
    let idatTotal = 0;
    let ended = false;
    let sawPlte = false;

    while (offset + 12 <= buf.byteLength) {
      throwIfAborted(signal);
      const size = readU32(buf, offset);
      if (size > MAX_BYTES) throw fail('chunk-too-large');
      const typeStart = offset + 4;
      const dataStart = offset + 8;
      const end = dataStart + size + 4;
      if (end > buf.byteLength) throw fail('truncated-chunk');
      const type = chunkType(buf, typeStart);
      if (!/^[A-Za-z]{4}$/.test(type) || (type.charCodeAt(2) & 0x20) !== 0) throw fail('invalid-chunk-type');
      if (crc32(buf, typeStart, dataStart + size) !== readU32(buf, dataStart + size)) {
        throw fail('bad-crc');
      }

      if (!sawIhdr) {
        if (type !== 'IHDR') throw fail('missing-ihdr');
        if (size !== 13) throw fail('bad-ihdr-length');
        const width = readU32(buf, dataStart);
        const height = readU32(buf, dataStart + 4);
        if (width !== TILE || height !== TILE) throw fail(`ihdr-${width}x${height}`);
        const bitDepth = buf[dataStart + 8];
        const colorType = buf[dataStart + 9];
        const compression = buf[dataStart + 10];
        const filterMethod = buf[dataStart + 11];
        const interlace = buf[dataStart + 12];
        channels = colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
        if (bitDepth !== 8 || !channels || compression !== 0 || filterMethod !== 0 || interlace !== 0) {
          throw fail('unsupported-png-encoding');
        }
        sawIhdr = true;
        offset = end;
        continue;
      }

      if (type === 'IDAT') {
        if (idatPhase === 'after') throw fail('noncontiguous-idat');
        idatPhase = 'during';
        idatTotal += size;
        if (idatTotal > MAX_BYTES) throw fail('idat-too-large');
        if (size > 0) idatParts.push(buf.subarray(dataStart, dataStart + size));
        offset = end;
        continue;
      }

      if (type === 'IHDR') throw fail('duplicate-ihdr');
      if (type === 'PLTE') {
        if (sawPlte || idatPhase !== 'before' || size === 0 || size > 768 || size % 3 !== 0) throw fail('invalid-plte');
        sawPlte = true;
      }

      if (idatPhase === 'during') idatPhase = 'after';

      if (type === 'IEND') {
        if (size !== 0) throw fail('bad-iend');
        if (idatPhase === 'before' || idatTotal === 0) throw fail('missing-idat');
        if (end !== buf.byteLength) throw fail('trailing-garbage');
        ended = true;
        offset = end;
        break;
      }

      if (isCriticalType(type) && !KNOWN_CRITICAL.has(type)) {
        throw fail(`unknown-critical-${type}`);
      }
      // PLTE and all ancillary (gAMA/cHRM/sRGB/iCCP/…) ignored numerically.
      offset = end;
    }

    if (!ended) throw fail('incomplete-png');

    const expected = (TILE * channels + 1) * TILE;
    const compressed = new Uint8Array(idatTotal);
    let w = 0;
    for (let i = 0; i < idatParts.length; i++) {
      compressed.set(idatParts[i], w);
      w += idatParts[i].byteLength;
    }

    throwIfAborted(signal);
    let raw;
    try {
      raw = await inflate(compressed, { maxBytes: expected, signal });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      if (signal && signal.aborted) throw abortError();
      if (err && err.code === 'INVALID_PNG') throw err;
      // Name check: injected errors may come from another realm than this IIFE.
      if (err && err.name === 'RangeError') {
        const msg = String(err.message || '');
        throw fail(msg.includes('maxBytes') ? 'inflate-too-large' : (msg || 'inflate-range'));
      }
      throw fail('invalid-idat');
    }
    throwIfAborted(signal);

    if (!(raw instanceof Uint8Array) && !ArrayBuffer.isView(raw)) {
      throw fail('wrong-decoded-size');
    }
    const rawBytes = asUint8(raw);
    if (rawBytes.byteLength !== expected) throw fail('wrong-decoded-size');

    const data = unfilter(rawBytes, TILE, TILE, channels);
    return { width: TILE, height: TILE, channels, data };
  }

  const api = {
    decode,
    TILE_SIZE: TILE,
    MAX_ENCODED_BYTES: MAX_BYTES,
    MAX_IDAT_BYTES: MAX_BYTES,
  };

  if (typeof window !== 'undefined') window.EngineTerrainNumericPng = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
