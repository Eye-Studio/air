import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { loadGlobalRelief } from '../env/browser/global-relief.mjs';

test('shared intersections admit global geometry only for an explicit world capability', () => {
  const scope = { window: {} };
  for (const file of ['global-relief.js', 'ray-intersections.js']) {
    vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${file}`, import.meta.url), 'utf8'), scope);
  }
  const create = scope.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL;
  assert.equal(create(), create({ globalRelief: false }));
  assert.doesNotMatch(create(), /binding\(18\)/);
  const active = create({ globalRelief: true });
  assert.match(active, /binding\(18\)/);
  assert.match(active, /let relief = intersectGlobalRelief\(ro, rd,/);
  assert.match(active, /var n = globalNormal/);
  assert.doesNotMatch(create({ globalRelief: true, worldGeometry: false }), /binding\(18\)/);
  assert.throws(() => create({ globalRelief: 'yes' }), /globalRelief must be boolean/);
});

test('global packet contains real elevations, independent snapshots and a conservative polar slope bound', () => {
  const width = 16, height = 8, radius = 6371000;
  const values = Float32Array.from({ length: width * height }, (_, i) => Math.sin(i * 2.17) * 4000);
  const relief = decodeGlobalRelief(encodeGlobalRelief(width, height, values));
  const packet = relief.gpuPacket(radius);
  assert.deepEqual(Array.from(packet.slice(0, 4)), [1, 1, width, height]);
  assert.ok(packet[6] >= 1);
  assert.deepEqual(packet.slice(16), values);
  for (const lat of [-89.9999, -89, -70, -30, 0, 60, 89, 89.9999]) {
    for (let lon = -180; lon < 180; lon += 7.5) {
      const delta = 0.000001;
      const phi = lat * Math.PI / 180, d = delta * Math.PI / 180;
      const r = radius + packet[4];
      const north = (relief.sampleHeight(lat + delta, lon) - relief.sampleHeight(lat - delta, lon)) / (2 * d * r);
      const east = (relief.sampleHeight(lat, lon + delta) - relief.sampleHeight(lat, lon - delta)) / (2 * d * r * Math.cos(phi));
      assert.ok(Math.sqrt(1 + north ** 2 + east ** 2) <= packet[6], `gradient bound at ${lat},${lon}`);
    }
  }
  packet[16] = 9999;
  assert.notEqual(relief.gpuPacket(radius)[16], 9999);
  assert.throws(() => relief.gpuPacket(NaN), /radius/);
});

test('permanent entire-planet ETOPO overview is pinned, decoded and uploaded through the actual host loader', async () => {
  const bytes = readFileSync(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b');
  const requests = [];
  const loaded = await loadGlobalRelief({ radius: 6371000, fetch: async (url, options) => {
    requests.push({ url, options });
    return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
  } });
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /assets\/world\/terrain\/global\/relief-10min.airdem$/);
  assert.equal(loaded.relief.coverage, 'global');
  assert.equal(loaded.relief.width, 2160);
  assert.equal(loaded.packet.length, 16 + 2160 * 1080);
  assert.ok(loaded.relief.sampleHeight(46.5, 9.5) > 1000, 'Alps actual elevation');
  assert.ok(loaded.relief.sampleHeight(28, 86.9) > 5000, 'Himalaya actual elevation');
  assert.equal(loaded.relief.sampleHeight(90, -180), loaded.relief.sampleHeight(90, 150));
  assert.equal(loaded.relief.sampleHeight(-90, -180), loaded.relief.sampleHeight(-90, 150));
  assert.equal(loaded.relief.sampleHeight(0, -180), loaded.relief.sampleHeight(0, 180));
  assert.ok(loaded.packet[6] > 1 && loaded.packet[6] < 1.2);
});

test('global loader rejects truncation, advertised excess, corruption and pre-aborted lifetime', async () => {
  for (const response of [
    () => new Response(new Uint8Array(10)),
    () => new Response(new Uint8Array(1), { headers: { 'content-length': '999999999' } }),
    () => new Response(new Uint8Array(9331232)),
  ]) {
    await assert.rejects(loadGlobalRelief({ radius: 6371000, fetch: async () => response() }), /size|incomplete|integrity/);
  }
  const abort = new AbortController(); abort.abort(Error('closed scene'));
  await assert.rejects(loadGlobalRelief({ radius: 6371000, signal: abort.signal, fetch: async (_url, options) => {
    assert.ok(options.signal.aborted); throw options.signal.reason;
  } }), /closed scene/);
});
