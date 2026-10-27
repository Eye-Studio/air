import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import preparation from '../assets/world/imagery/esa-worldcover-2021/preparation.json' with { type: 'json' };
import annual from '../assets/world/imagery/esa-worldcover-2021/annual-v2/preparation.json' with { type: 'json' };
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { planPlanetDetail, createPlanetDetailPack } from '../env/browser/planet-detail-imagery.mjs';
import { createPlanetImagery } from '../env/browser/planet-imagery.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';

const view = { latitude: 46.5, longitude: 9.5, height: 3000 };
const parent = imageryWindowAt(view.latitude, view.longitude, 7);
const bitmap = size => ({ width: size, height: size, closed: 0, close() { this.closed++; } });
test('prepared detail plans use planet coordinates, parent and bounded1024 atlas', () => {
  const plan = planPlanetDetail(parent, view, preparation);
  assert.equal(plan.parentPlan, parent); assert.equal(plan.width, 1024);
  assert.equal(plan.tiles.length, 1); assert.equal(plan.tiles[0].tile.key, preparation.tiles[0].key);
  assert.ok(plan.bounds.latMin < view.latitude && plan.bounds.latMax > view.latitude);
  for (const next of [{ ...view, height: 20001 }, { ...view, latitude: 0, longitude: 0 }, { ...view, latitude: 90 }])
    assert.equal(planPlanetDetail(parent, next, preparation), null);
});
test('PNG host verifies bytes/SHA/dimensions and owns bounded bitmap disposal', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const catalog = structuredClone(preparation);
  catalog.tiles = [catalog.tiles[0]];
  Object.assign(catalog.tiles[0], { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  const images = [], requests = [];
  const pack = createPlanetDetailPack({ catalog,
    fetch: async url => { requests.push(url); return new Response(bytes, { headers: { 'content-type': 'image/png' } }); },
    decode: async () => { const image = bitmap(512); images.push(image); return image; } });
  const plan = pack.plan(parent, view), signal = new AbortController().signal;
  await pack.load(plan, signal); await pack.load(plan, signal);
  assert.equal(requests.length, 1); assert.equal(pack.stats().resident, 1);
  pack.dispose(); pack.dispose(); assert.equal(images[0].closed, 1);
  await assert.rejects(pack.load(plan, signal), /abort/i);
  const bad = createPlanetDetailPack({ catalog,
    fetch: async () => new Response(new Uint8Array(4), { headers: { 'content-type': 'image/png' } }),
    decode: async () => { throw Error('must not decode corrupt data'); } });
  await assert.rejects(bad.load(plan, signal), /integrity/); bad.dispose();
});

function host(detailPack, composeDetail) {
  const events = [], statuses = [], jpeg = new Uint8Array([255, 216, 255, 217]);
  const h = createPlanetImagery({ detailPack, composeDetail, localManifest: { tiles: {} },
    fetch: async () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
    decode: async () => bitmap(512), compose: async () => bitmap(1024),
    onTile: sample => events.push(sample), onStatus: text => statuses.push(text) });
  return { h, events, statuses };
}
test('parent publishes before detail; stable detail does not recompose every frame', async () => {
  let release, loads = 0, compositions = 0, disposed = 0;
  const pack = { plan: p => ({ ...planPlanetDetail(p, view, preparation) }), source: { sourceResolutionMeters: 10 },
    load: () => { loads++; return new Promise(resolve => { release = resolve; }); }, dispose() { disposed++; } };
  const { h, events } = host(pack, async () => { compositions++; return bitmap(1024); });
  h.update(view);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.length, 1); assert.equal(events[0].zoom, 7);
  release([{ tile: preparation.tiles[0], image: bitmap(512) }]); await h.settled();
  assert.equal(events.length, 2); assert.equal(events[1].zoom, 12);
  h.update(view); await h.settled(); assert.equal(loads, 1); assert.equal(compositions, 1);
  h.dispose(); assert.equal(disposed, 1);
});
test('detail failure falls back to real parent without retry storms or stale publication', async () => {
  let loads = 0;
  const pack = { plan: p => planPlanetDetail(p, view, preparation), load: async () => { loads++; throw Error('offline'); }, dispose() {} };
  const { h, events } = host(pack, async () => { throw Error('must not compose'); });
  h.update(view); await h.settled();
  h.update(view); await h.settled(); h.update(view); await h.settled();
  assert.equal(loads, 1); assert.equal(events.length, 1); assert.equal(events[0].zoom, 7); h.dispose();
});

test('partial real detail publication reports missing layers rather than full readiness', async () => {
  const pack = { plan: p => ({ ...planPlanetDetail(p, view, preparation), tiles: [{}, {}] }),
    load: async () => [{ tile: preparation.tiles[0], image: bitmap(512) }], dispose() {} };
  const { h, events, statuses } = host(pack, async () => bitmap(1024));
  h.update(view); await h.settled();
  assert.equal(events.length, 2);
  assert.match(statuses.at(-1), /partial 1\/2 layers; missing detail unavailable/);
  h.dispose();
});
test('release includes only pinned detail PNGs, not source ranges or unknown files', () => {
  const root = 'assets/world/imagery/esa-worldcover-2021/annual-v2';
  assert.equal(includeReleaseAsset(`${root}/${annual.tiles[0].file}`), true);
  for (const path of ['source', 'source/N46E009/0-1024.bin', 'tiles/12/4312/989.json', 'tiles/12/0/0.png', 'preparation.json.tmp'])
    assert.equal(includeReleaseAsset(`${root}/${path}`), false);
});
