import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function loadApi(globals = {}) {
  const context = vm.createContext({
    module: { exports: {} },
    window: {},
    Uint8Array,
    ArrayBuffer,
    DecompressionStream,
    ...globals,
  });
  vm.runInContext(
    readFileSync(new URL('../engine/terrain/numeric-png.js', import.meta.url), 'utf8'),
    context,
  );
  return {
    api: context.module.exports,
    windowApi: context.window.EngineTerrainNumericPng,
  };
}

const { api } = loadApi();
const { decode, TILE_SIZE, MAX_ENCODED_BYTES } = api;

test('accepts ArrayBuffer from another realm without constructor injection', async () => {
  const context = vm.createContext({ module: { exports: {} }, DecompressionStream });
  vm.runInContext(readFileSync(new URL('../engine/terrain/numeric-png.js', import.meta.url), 'utf8'), context);
  const { png, expected } = makePng();
  const buffer = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength);
  const result = await context.module.exports.decode(buffer);
  assert.deepEqual(Array.from(result.data), Array.from(expected));
});

test('rejects duplicate IHDR, invalid chunk types and post-IDAT palette', async () => {
  const { png } = makePng();
  const ihdr = png.subarray(8, 33);
  const duplicate = Buffer.concat([png.subarray(0, 33), ihdr, png.subarray(33)]);
  await assert.rejects(decode(duplicate), /duplicate-ihdr/);
  const invalidType = makePng({ extras: [chunk('abca', Buffer.alloc(0))] }).png;
  await assert.rejects(decode(invalidType), /invalid-chunk-type/);
  const paletteAfterData = Buffer.concat([png.subarray(0, -12), chunk('PLTE', Buffer.alloc(3)), png.subarray(-12)]);
  await assert.rejects(decode(paletteAfterData), /invalid-plte/);
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length);
  result.write(type, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, result.length - 4)), result.length - 4);
  return result;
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

/** Independent Node zlib PNG fixture: filters 0..4, RGB (type2) or RGBA (type6). */
function makePng({ filter = 0, channels = 3, pixel, extras = [], splitIdat = false } = {}) {
  const width = TILE_SIZE;
  const height = TILE_SIZE;
  const stride = width * channels + 1;
  const raw = Buffer.alloc(stride * height);
  const prev = new Uint8Array(width * channels);
  const cur = new Uint8Array(width * channels);
  const fill = pixel || ((x, y, c) => (x * 3 + y * 5 + c * 17) & 255);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) cur[x * channels + c] = fill(x, y, c);
    }
    const rowOff = y * stride;
    raw[rowOff] = filter;
    for (let i = 0; i < width * channels; i++) {
      const v = cur[i];
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let filt;
      if (filter === 0) filt = v;
      else if (filter === 1) filt = (v - a) & 255;
      else if (filter === 2) filt = (v - b) & 255;
      else if (filter === 3) filt = (v - ((a + b) >> 1)) & 255;
      else if (filter === 4) filt = (v - paeth(a, b, c)) & 255;
      else throw new Error('bad filter');
      raw[rowOff + 1 + i] = filt;
    }
    prev.set(cur);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw);
  const parts = [PNG_SIGNATURE, chunk('IHDR', ihdr), ...extras];
  if (splitIdat && compressed.length > 2) {
    const mid = compressed.length >> 1;
    parts.push(chunk('IDAT', compressed.subarray(0, mid)));
    parts.push(chunk('IDAT', compressed.subarray(mid)));
  } else {
    parts.push(chunk('IDAT', compressed));
  }
  parts.push(chunk('IEND', Buffer.alloc(0)));
  const expected = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) expected[(y * width + x) * channels + c] = fill(x, y, c);
    }
  }
  return { png: Buffer.concat(parts), expected };
}

function expectedPixels(channels, pixel) {
  const fill = pixel || ((x, y, c) => (x * 3 + y * 5 + c * 17) & 255);
  const out = new Uint8Array(TILE_SIZE * TILE_SIZE * channels);
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      for (let c = 0; c < channels; c++) out[(y * TILE_SIZE + x) * channels + c] = fill(x, y, c);
    }
  }
  return out;
}

test('window.EngineTerrainNumericPng and CommonJS expose decode', () => {
  assert.equal(typeof decode, 'function');
  assert.equal(TILE_SIZE, 256);
  assert.equal(MAX_ENCODED_BYTES, 1024 * 1024);
  const { api: cjs, windowApi } = loadApi();
  assert.equal(typeof cjs.decode, 'function');
  assert.equal(typeof windowApi.decode, 'function');
  assert.equal(cjs, windowApi);
});

test('filters 0..4 decode byte-exact for RGB and RGBA', async () => {
  for (const channels of [3, 4]) {
    const refs = [];
    for (let filter = 0; filter <= 4; filter++) {
      const { png, expected } = makePng({ filter, channels });
      const result = await decode(png);
      assert.equal(result.width, 256);
      assert.equal(result.height, 256);
      assert.equal(result.channels, channels);
      assert.equal(result.data.byteLength, 256 * 256 * channels);
      assert.deepEqual(result.data, expected);
      refs.push(result.data);
    }
    for (let i = 1; i < refs.length; i++) assert.deepEqual(refs[i], refs[0]);
  }
});

test('ignores colour/gamma ancillary chunks without transforming samples', async () => {
  const gAMA = Buffer.alloc(4);
  gAMA.writeUInt32BE(45455);
  const sRGB = Buffer.from([0]);
  const { png, expected } = makePng({
    filter: 1,
    channels: 3,
    extras: [chunk('gAMA', gAMA), chunk('sRGB', sRGB)],
  });
  const result = await decode(png);
  assert.deepEqual(result.data, expected);
});

test('contiguous split IDAT aggregates and decodes', async () => {
  const { png, expected } = makePng({ filter: 2, channels: 4, splitIdat: true });
  const result = await decode(png);
  assert.deepEqual(result.data, expected);
});

test('rejects CRC tamper', async () => {
  const { png } = makePng({ filter: 0, channels: 3 });
  const bad = Buffer.from(png);
  bad[20] ^= 0xff;
  await assert.rejects(() => decode(bad), (err) => err.reason === 'bad-crc');
});

test('rejects invalid format cases', async () => {
  await assert.rejects(() => decode(Buffer.from([1, 2, 3])), (err) => (
    err.reason === 'too-short' || err.reason === 'bad-signature'
  ));

  const { png } = makePng();
  const badSig = Buffer.from(png);
  badSig[0] = 0;
  await assert.rejects(() => decode(badSig), (err) => err.reason === 'bad-signature');

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(128, 0);
  ihdr.writeUInt32BE(128, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const wrongDim = Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc(1))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  await assert.rejects(() => decode(wrongDim), (err) => /^ihdr-/.test(err.reason));

  const unknownCrit = makePng({
    extras: [chunk('CXYZ', Buffer.from([0]))],
  });
  await assert.rejects(() => decode(unknownCrit.png), (err) => err.reason === 'unknown-critical-CXYZ');

  const trail = Buffer.concat([png, Buffer.from([0])]);
  await assert.rejects(() => decode(trail), (err) => err.reason === 'trailing-garbage');

  const width = TILE_SIZE;
  const channels = 3;
  const stride = width * channels + 1;
  const raw = Buffer.alloc(stride * TILE_SIZE);
  for (let row = 0; row < TILE_SIZE; row++) raw[row * stride] = 0;
  const z = deflateSync(raw);
  const mid = z.length >> 1;
  const ihdrOk = Buffer.alloc(13);
  ihdrOk.writeUInt32BE(256, 0);
  ihdrOk.writeUInt32BE(256, 4);
  ihdrOk[8] = 8; ihdrOk[9] = 2;
  const nonContig = Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdrOk),
    chunk('IDAT', z.subarray(0, mid)),
    chunk('tEXt', Buffer.from('Comment\0x')),
    chunk('IDAT', z.subarray(mid)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  await assert.rejects(() => decode(nonContig), (err) => err.reason === 'noncontiguous-idat');
});

test('rejects oversize encoded PNG', async () => {
  const huge = Buffer.alloc(MAX_ENCODED_BYTES + 1, 0);
  PNG_SIGNATURE.copy(huge, 0);
  await assert.rejects(() => decode(huge), (err) => err.reason === 'encoded-too-large');
});

test('cancellation via AbortSignal', async () => {
  const { png } = makePng({ filter: 0, channels: 3 });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => decode(png, { signal: controller.signal }), { name: 'AbortError' });

  let resolveInflate;
  const slow = new Promise((resolve) => { resolveInflate = resolve; });
  const mid = new AbortController();
  const pending = decode(png, {
    signal: mid.signal,
    inflate: async () => {
      mid.abort();
      await slow;
      return new Uint8Array((256 * 3 + 1) * 256);
    },
  });
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  resolveInflate();
  await rejected;
});

test('injected inflate oversize and wrong length are rejected', async () => {
  const { png } = makePng({ filter: 0, channels: 3 });
  const expected = (256 * 3 + 1) * 256;

  await assert.rejects(
    () => decode(png, {
      inflate: async (_c, { maxBytes }) => {
        assert.equal(maxBytes, expected);
        return new Uint8Array(expected + 8);
      },
    }),
    (err) => err.reason === 'wrong-decoded-size',
  );

  await assert.rejects(
    () => decode(png, {
      inflate: async () => new Uint8Array(expected - 1),
    }),
    (err) => err.reason === 'wrong-decoded-size',
  );

  await assert.rejects(
    () => decode(png, {
      inflate: async (_c, { maxBytes }) => {
        throw new RangeError(`inflated output exceeds maxBytes ${maxBytes}`);
      },
    }),
    (err) => err.reason === 'inflate-too-large',
  );
});

test('default DecompressionStream path is numeric (no colour transform)', async () => {
  assert.equal(typeof DecompressionStream, 'function');
  const pixel = (x, y, c) => ((x + y * 2 + c * 9) * 13) & 255;
  const { png } = makePng({ filter: 4, channels: 3, pixel });
  const result = await decode(png);
  assert.deepEqual(result.data, expectedPixels(3, pixel));
  assert.equal(result.data[0], pixel(0, 0, 0));
  assert.equal(result.data[1], pixel(0, 0, 1));
  assert.equal(result.data[2], pixel(0, 0, 2));
});
