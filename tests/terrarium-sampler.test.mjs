import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../engine/terrain/terrarium-sampler.js', import.meta.url), 'utf8');

function loadViaWindow() {
  const context = vm.createContext({ window: {}, Math });
  vm.runInContext(source, context);
  return context.window.EngineTerrariumSampler;
}

function loadViaCommonJS() {
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, Math });
  vm.runInContext(source, context);
  return module.exports;
}

const S = loadViaWindow();
const SCjs = loadViaCommonJS();

const near = (a, b, tol = 1e-9) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);

function encodeHeight(h) {
  const v = h + 32768;
  const R = Math.floor(v / 256);
  const G = Math.floor(v - R * 256);
  const B = Math.round((v - R * 256 - G) * 256);
  return [R, G, Math.max(0, Math.min(255, B))];
}

/** Independent analytic elevation from global pixel indices. */
function analyticHeight(globalX, globalY) {
  return 100 + globalX * 0.5 + globalY * 0.25;
}

function makeAnalyticTile(z, x, y, channels = 3) {
  const n = 2 ** z;
  const data = new Uint8Array(256 * 256 * channels);
  for (let py = 0; py < 256; py++) {
    for (let px = 0; px < 256; px++) {
      const gx = x * 256 + px;
      const gy = y * 256 + py;
      const wrappedX = ((gx % (n * 256)) + n * 256) % (n * 256);
      const [r, g, b] = encodeHeight(analyticHeight(wrappedX, gy));
      const o = (py * 256 + px) * channels;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      if (channels === 4) data[o + 3] = 255;
    }
  }
  return { width: 256, height: 256, channels, data };
}

/** Independent half-pixel lon/lat for a pixel center (cooker convention). */
function pixelCenterLonLat(zoom, tileX, tileY, px, py) {
  const n = 2 ** zoom;
  const mx = (tileX + (px + 0.5) / 256) / n;
  const my = (tileY + (py + 0.5) / 256) / n;
  const lon = mx * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * (180 / Math.PI);
  return { lat, lon };
}

function continuousToLonLat(fx, fy, zoom) {
  const n = 2 ** zoom;
  const mx = (fx + 0.5) / (n * 256);
  const my = (fy + 0.5) / (n * 256);
  const lon = ((((mx * 360 - 180) % 360) + 540) % 360) - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * (180 / Math.PI);
  return { lat, lon };
}

function independentBilinear(fx, fy, zoom) {
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const n = 2 ** zoom;
  const heights = [];
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    let gx = x0 + dx;
    const gy = y0 + dy;
    if (gy < 0 || gy >= n * 256) throw new Error('out of mercator');
    gx = ((gx % (n * 256)) + n * 256) % (n * 256);
    heights.push(analyticHeight(gx, gy));
  }
  const [h00, h10, h01, h11] = heights;
  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
}

function countingGetter(zoom, channels = 3) {
  const counts = new Map();
  const calls = [];
  async function getTile({ z, x, y, signal }) {
    if (signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    assert.equal(z, zoom);
    const key = `${z}/${x}/${y}`;
    counts.set(key, (counts.get(key) || 0) + 1);
    calls.push(key);
    return makeAnalyticTile(z, x, y, channels);
  }
  return { getTile, counts, calls };
}

test('IIFE window export and CommonJS export agree', () => {
  assert.equal(typeof S.create, 'function');
  assert.equal(typeof SCjs.create, 'function');
  assert.equal(S.TILE_SIZE, 256);
  assert.equal(SCjs.TILE_SIZE, 256);
  assert.equal(S.MERCATOR_MAX_LAT, SCjs.MERCATOR_MAX_LAT);
  assert.equal(S.MAX_ZOOM, 15);
});

test('pixel-center sample matches analytic Terrarium height', async () => {
  const zoom = 3;
  const { getTile, counts } = countingGetter(zoom);
  const sampler = S.create({ getTile, zoom });
  const { lat, lon } = pixelCenterLonLat(zoom, 2, 1, 5, 7);
  const h = await sampler.sample({ lat, lon });
  near(h, analyticHeight(2 * 256 + 5, 1 * 256 + 7), 1 / 256 + 1e-9);
  assert.equal(counts.size, 1);
  assert.equal([...counts.values()][0], 1);
});

test('RGBA channel path and interior bilinear across tile seam', async () => {
  const zoom = 2;
  const { getTile, counts } = countingGetter(zoom, 4);
  const sampler = S.create({ getTile, zoom });

  const fx = 256 - 0.25;
  const fy = 10.25;
  const { lat, lon } = continuousToLonLat(fx, fy, zoom);

  const expected = independentBilinear(fx, fy, zoom);
  const h = await sampler.sample({ lat, lon });
  near(h, expected, 1 / 256 + 1e-6);

  assert.equal(counts.get(`${zoom}/0/0`), 1);
  assert.equal(counts.get(`${zoom}/1/0`), 1);
  assert.equal([...counts.values()].reduce((a, b) => a + b, 0), 2);
});

test('date-line wrap dedups corner tiles and matches independent bilinear', async () => {
  const zoom = 2;
  const n = 4;
  const { getTile, counts, calls } = countingGetter(zoom);
  const sampler = S.create({ getTile, zoom });

  // Lon slightly west of +180; continuous X may normalize near 0 or n*256.
  const fx = n * 256 - 0.25;
  const fy = 128.25;
  const { lat, lon } = continuousToLonLat(fx, fy, zoom);
  assert.ok(lon > 179 || lon < -179);

  const { fx: sfx, fy: sfy } = S.lonLatToContinuousPixel(lat, lon, zoom);
  near(sfy, fy, 1e-6);
  // Equivalent after wrap: sfx ≡ fx (mod n*256).
  const span = n * 256;
  const wrap = (v) => ((v % span) + span) % span;
  near(wrap(sfx), wrap(fx), 1e-6);

  const expected = independentBilinear(sfx, sfy, zoom);
  const h = await sampler.sample({ lat, lon });
  near(h, expected, 1 / 256 + 1e-5);

  const keys = [...counts.keys()];
  assert.ok(keys.some((k) => k.includes(`/${n - 1}/`)), `expected tile x=${n - 1}, got ${keys}`);
  assert.ok(keys.some((k) => /\/0\//.test(k)), `expected tile x=0, got ${keys}`);
  for (const c of counts.values()) assert.equal(c, 1);
  assert.equal(calls.length, counts.size);
});

test('Mercator pole domain rejects; no fabricated heights', async () => {
  const zoom = 4;
  const { getTile, counts } = countingGetter(zoom);
  const sampler = S.create({ getTile, zoom });
  await assert.rejects(() => sampler.sample({ lat: 86, lon: 0 }), /Mercator|polar|fabricat/i);
  await assert.rejects(() => sampler.sample({ lat: -85.1, lon: 10 }), /Mercator|polar|fabricat/i);
  assert.equal(counts.size, 0);
});

test('invalid create/sample inputs fail closed', async () => {
  assert.throws(() => S.create({}), /getTile/);
  assert.throws(() => S.create({ getTile: () => {}, zoom: 1.5 }), /zoom/);
  assert.throws(() => S.create({ getTile: () => {}, zoom: -1 }), /zoom/);
  assert.throws(() => S.create({ getTile: () => {}, zoom: 16 }), /zoom/);
  assert.throws(() => S.create({ getTile: () => {}, zoom: Number.NaN }), /zoom|finite/);

  const sampler = S.create({ getTile: async () => makeAnalyticTile(1, 0, 0), zoom: 1 });
  await assert.rejects(() => sampler.sample({ lat: Number.NaN, lon: 0 }), /finite|latitude/);
  await assert.rejects(() => sampler.sample({ lat: 0, lon: Number.POSITIVE_INFINITY }), /finite/);
  await assert.rejects(() => sampler.sample({ lat: 91, lon: 0 }), /latitude/);
  await assert.rejects(() => sampler.sample({ lat: null, lon: 0 }), /finite/);
  await assert.rejects(() => sampler.sample({ lat: 0, lon: '0' }), /finite/);
  assert.throws(() => S.create({ getTile: () => {}, zoom: '2' }), /finite/);
});

test('malformed tile buffers are rejected', async () => {
  const zoom = 1;
  const cases = [
    { width: 128, height: 256, channels: 3, data: new Uint8Array(128 * 256 * 3) },
    { width: 256, height: 256, channels: 2, data: new Uint8Array(256 * 256 * 2) },
    { width: 256, height: 256, channels: 3, data: new Uint8Array(10) },
    { width: 256, height: 256, channels: 3, data: new Uint8Array(256 * 256 * 3 + 1) },
    { width: 256, height: 256, channels: 3, data: [1, 2, 3] },
  ];
  for (const bad of cases) {
    const sampler = S.create({
      zoom,
      getTile: async () => bad,
    });
    await assert.rejects(() => sampler.sample({ lat: 0, lon: 0 }), /tile|buffer|channels|Uint8Array|width|height/i);
  }
});

test('AbortSignal cancels and propagates without caching across calls', async () => {
  const zoom = 2;
  let fetches = 0;
  const sampler = S.create({
    zoom,
    getTile: async ({ signal }) => {
      fetches += 1;
      if (signal?.aborted) {
        const err = new Error('getter-aborted');
        err.name = 'AbortError';
        throw err;
      }
      return makeAnalyticTile(zoom, 0, 0);
    },
  });

  const ac = new AbortController();
  ac.abort(new Error('cancel-me'));
  await assert.rejects(() => sampler.sample({ lat: 0, lon: 0, signal: ac.signal }), /cancel-me|AbortError|aborted/);

  const before = fetches;
  const h = await sampler.sample({ lat: 0, lon: 0 });
  assert.ok(Number.isFinite(h));
  assert.ok(fetches > before);

  let seen = 0;
  const sampler2 = S.create({
    zoom,
    getTile: async () => {
      seen += 1;
      return makeAnalyticTile(zoom, 0, 0);
    },
  });
  const ac3 = new AbortController();
  ac3.abort();
  await assert.rejects(
    () => sampler2.sample({ lat: 0, lon: 0, signal: ac3.signal }),
    /AbortError|aborted/
  );
  assert.equal(seen, 0);
});

test('getter errors propagate; deterministic per-call dedup counts', async () => {
  const zoom = 2;
  const boom = new Error('tile-io-fail');
  await assert.rejects(
    () =>
      S.create({
        zoom,
        getTile: async () => {
          throw boom;
        },
      }).sample({ lat: 0, lon: 0 }),
    (err) => err === boom
  );

  const { getTile, counts } = countingGetter(zoom);
  const sampler = S.create({ getTile, zoom });
  await sampler.sample({ lat: 12, lon: -40 });
  const firstTotal = [...counts.values()].reduce((a, b) => a + b, 0);
  counts.clear();
  await sampler.sample({ lat: 12, lon: -40 });
  const secondTotal = [...counts.values()].reduce((a, b) => a + b, 0);
  assert.equal(firstTotal, secondTotal);
  for (const c of counts.values()) assert.equal(c, 1);
});

test('first and last row centers do not require zero-weight outside neighbors', async () => {
  const zoom = 2;
  const { getTile } = countingGetter(zoom);
  const sampler = S.create({ zoom, getTile });
  for (const fy of [0, 1023]) {
    const fx = 50;
    const { lat, lon } = continuousToLonLat(fx, fy, zoom);
    near(await sampler.sample({ lat, lon }), analyticHeight(fx, fy), 1e-8);
  }
  assert.throws(() => S.resolvePixel(NaN, 0, 2), /finite/);
  assert.throws(() => S.resolvePixel(0, 0, '2'), /finite/);
});
