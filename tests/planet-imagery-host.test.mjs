import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPlanetImagery } from '../env/browser/planet-imagery.mjs';
import { imageryTileAt } from '../engine/world/planet-surface-source.mjs';

const jpeg = new Uint8Array([255, 216, 255, 217]);
const position = (latitude = 23, longitude = 0, height = 100) => ({ latitude, longitude, height });
function harness(options = {}) {
  const requests = [], published = [], images = [], statuses = [];
  const host = createPlanetImagery({
    localManifest: { version: 1, tiles: {} },
    fetch: async url => { requests.push(url); return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }); },
    decode: async () => {
      const image = { width: 512, height: 512, closed: 0, close() { this.closed++; } };
      images.push(image); return image;
    },
    onTile: tile => published.push(tile), onStatus: text => statuses.push(text), ...options,
  });
  return { host, requests, published, images, statuses };
}

test('imagery host is lazy, publishes geographic photos and reuses bounded residency', async () => {
  const h = harness({ maxResident: 2 });
  assert.equal(h.requests.length, 0);
  h.host.update(position()); await h.host.settled();
  assert.equal(h.published[0].kind, 'satellite-imagery');
  assert.deepEqual(h.published[0].bounds, imageryTileAt(23, 0, 7).bounds);
  assert.equal(h.published[0].source.sourceResolutionMeters, 500);
  h.host.update(position(-23, 20)); await h.host.settled();
  assert.ok(h.published[1].bounds.latMax < 0);
  h.host.update(position()); await h.host.settled();
  assert.equal(h.requests.length, 2);
  h.host.update(position(40, 50)); await h.host.settled();
  assert.equal(h.host.stats().resident, 2);
  assert.equal(h.images[1].closed, 1);
  h.host.dispose();
  assert.ok(h.images.every(image => image.closed === 1));
});

test('only one request runs and stale camera requests cannot publish', async () => {
  let resolve;
  const h = harness({ fetch: () => new Promise(done => { resolve = done; }) });
  h.host.update(position());
  await Promise.resolve();
  h.host.update(position(-23, 80));
  resolve(new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
  await h.host.settled();
  assert.equal(h.published.length, 0);
  h.host.dispose();
});

test('dispose aborts IO and closes late decode without publishing', async () => {
  let finish, requestSignal;
  const h = harness({
    fetch: async (_url, options) => { requestSignal = options.signal; return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }); },
    decode: () => new Promise(resolve => { finish = resolve; }),
  });
  h.host.update(position());
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  h.host.dispose();
  const image = { width: 512, height: 512, closed: false, close() { this.closed = true; } };
  finish(image); await h.host.settled();
  assert.ok(requestSignal.aborted);
  assert.ok(image.closed);
  assert.equal(h.published.length, 0);
});

test('failures are bounded, never replace the globe and reject malformed images', async () => {
  for (const fetch of [
    async () => new Response('failure', { status: 503 }),
    async () => new Response(jpeg, { headers: { 'content-type': 'text/html' } }),
    async () => new Response(new Uint8Array([0, 0]), { headers: { 'content-type': 'image/jpeg' } }),
    async () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg', 'content-length': '3000000' } }),
  ]) {
    let calls = 0;
    const h = harness({ fetch: (...args) => { calls++; return fetch(...args); } });
    for (let i = 0; i < 5; i++) { h.host.update(position()); await h.host.settled(); }
    assert.equal(calls, 2);
    assert.equal(h.published.length, 0);
    assert.match(h.statuses.at(-1), /overview retained/);
    h.host.dispose();
  }
});

test('permanent assets verify SHA and never silently substitute corrupt data', async () => {
  const tile = imageryTileAt(23, 0, 7);
  const entry = { file: '7/128/47.jpg', bytes: jpeg.length, sha256: createHash('sha256').update(jpeg).digest('hex') };
  for (const valid of [true, false]) {
    const h = harness({ localManifest: { version: 1, tiles: { [tile.key]: { ...entry, sha256: valid ? entry.sha256 : '0'.repeat(64) } } } });
    h.host.update(position()); await h.host.settled();
    assert.equal(h.requests[0], '/assets/world/imagery/nasa-blue-marble/7/128/47.jpg');
    assert.equal(h.published.length, valid ? 1 : 0);
    h.host.dispose();
  }
});

test('far orbit clears detail and does not fetch a huge overview WMS request', async () => {
  const h = harness();
  h.host.update(position(23, 0, 2000000)); await h.host.settled();
  assert.equal(h.requests.length, 0);
  h.host.update(position()); await h.host.settled();
  h.host.update(position(23, 0, 2000000)); await h.host.settled();
  assert.equal(h.published.at(-1), null);
  assert.equal(h.host.stats().activeKey, '');
  assert.equal(h.requests.length, 1);
  h.host.dispose();
});
