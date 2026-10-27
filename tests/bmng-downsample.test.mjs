import test from 'node:test';
import assert from 'node:assert/strict';
import { downsampleBmngChildren } from '../tools/bmng-downsample.mjs';

const EDGE = 512;
const BYTES = EDGE * EDGE * 4;
const KEYS = ['north-west', 'north-east', 'south-west', 'south-east'];

function solid(r, g, b, alpha = 255) {
  const data = new Uint8Array(BYTES);
  for (let i = 0; i < BYTES; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = alpha;
  }
  return { width: EDGE, height: EDGE, data };
}

function childrenOf(factory) {
  const out = {};
  for (const key of KEYS) out[key] = factory(key);
  return out;
}

function pixel(buf, x, y) {
  const i = (y * EDGE + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

test('constant asymmetric RGB is preserved and output stays opaque', () => {
  const rgb = { 'north-west': [40, 80, 120], 'north-east': [10, 200, 30],
    'south-west': [250, 5, 90], 'south-east': [1, 2, 255] };
  const children = childrenOf(key => solid(...rgb[key]));
  const snapshots = Object.fromEntries(KEYS.map(k => [k, Uint8Array.from(children[k].data)]));
  const out = downsampleBmngChildren(children);
  assert.equal(out.length, BYTES);
  assert.ok(out instanceof Uint8Array);
  for (const key of KEYS) assert.deepEqual(children[key].data, snapshots[key], 'no mutation');
  const samples = {
    'north-west': [0, 0], 'north-east': [256, 0],
    'south-west': [0, 256], 'south-east': [511, 511],
  };
  for (const [key, [x, y]] of Object.entries(samples)) {
    assert.deepEqual(pixel(out, x, y), [...rgb[key], 255]);
  }
  for (let i = 3; i < BYTES; i += 4) assert.equal(out[i], 255);
});

test('50% black/white averages to 188 in linear light, not 128', () => {
  const data = new Uint8Array(BYTES);
  for (let y = 0; y < EDGE; y++) {
    for (let x = 0; x < EDGE; x++) {
      const v = ((x ^ y) & 1) ? 255 : 0;
      const i = (y * EDGE + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const out = downsampleBmngChildren(childrenOf(() => ({
    width: EDGE, height: EDGE, data: Uint8Array.from(data),
  })));
  for (const [x, y] of [[0, 0], [255, 0], [0, 255], [511, 511], [128, 300]]) {
    assert.deepEqual(pixel(out, x, y), [188, 188, 188, 255]);
  }
  assert.notEqual(out[0], 128);
});

test('quadrants map from the correct child and sharp edges stay unblended across children', () => {
  const make = (r, g, b) => solid(r, g, b);
  const children = {
    'north-west': make(255, 0, 0),
    'north-east': make(0, 255, 0),
    'south-west': make(0, 0, 255),
    'south-east': make(255, 255, 0),
  };
  // Sharp vertical edge inside NW: left half black, right half white on red channel only.
  const nw = children['north-west'].data;
  for (let y = 0; y < EDGE; y++) {
    for (let x = 0; x < EDGE; x++) {
      const i = (y * EDGE + x) * 4;
      nw[i] = x < 256 ? 0 : 255;
      nw[i + 1] = 0; nw[i + 2] = 0; nw[i + 3] = 255;
    }
  }
  const out = downsampleBmngChildren(children);
  assert.deepEqual(pixel(out, 127, 10), [0, 0, 0, 255]);
  assert.deepEqual(pixel(out, 128, 10), [255, 0, 0, 255]);
  assert.deepEqual(pixel(out, 255, 10), [255, 0, 0, 255]);
  assert.deepEqual(pixel(out, 256, 10), [0, 255, 0, 255]);
  assert.deepEqual(pixel(out, 10, 255), [0, 0, 0, 255]);
  assert.deepEqual(pixel(out, 10, 256), [0, 0, 255, 255]);
  assert.deepEqual(pixel(out, 400, 400), [255, 255, 0, 255]);
});

test('rejects invalid input, dimensions, typed length, and non-opaque alpha', () => {
  const good = childrenOf(() => solid(1, 2, 3));
  assert.throws(() => downsampleBmngChildren(null), /children/i);
  assert.throws(() => downsampleBmngChildren({ ...good, extra: good['north-west'] }), /unexpected/i);
  assert.throws(() => downsampleBmngChildren({}), /missing/i);
  const missing = { ...good }; delete missing['south-east'];
  assert.throws(() => downsampleBmngChildren(missing), /missing/i);
  assert.throws(() => downsampleBmngChildren({
    ...good, 'north-west': { width: 256, height: 512, data: good['north-west'].data },
  }), /dimensions/i);
  assert.throws(() => downsampleBmngChildren({
    ...good, 'north-east': { width: 512, height: 512, data: new Uint8Array(16) },
  }), /data/i);
  assert.throws(() => downsampleBmngChildren({
    ...good, 'south-west': { width: 512, height: 512, data: [0] },
  }), /data/i);
  const soft = solid(9, 9, 9);
  soft.data[7] = 254;
  assert.throws(() => downsampleBmngChildren({ ...good, 'south-east': soft }), /alpha/i);
});
