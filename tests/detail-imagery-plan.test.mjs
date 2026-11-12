import test from 'node:test';
import assert from 'node:assert/strict';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';
import { planPlanetDetail, createPlanetDetailPlanner } from '../engine/world/detail-imagery-plan.mjs';

const parent = { key: 'imagery-window/7/0/0' };

test('prepared catalog planner matches live planner across changing views and parents',()=>{
  const source=catalog(entryFor(46.5,9.5,12),entryFor(46.5,9.5,11),entryFor(0,179.99,8));
  const plan=createPlanetDetailPlanner(source);
  for(const latitude of [0,46.5,85])for(const longitude of [9.5,179.99,-180.01])
    for(const height of [0,3000,20001])for(const p of [parent,{key:'new-parent'}]){
      const view={latitude,longitude,height};
      assert.deepEqual(plan(p,view),planPlanetDetail(p,view,source));
    }
});

test('prepared planner snapshots addresses and cannot be poisoned through an old result',()=>{
  const source=catalog(entryFor(46.5,9.5,12)),view={latitude:46.5,longitude:9.5,height:3000};
  const plan=createPlanetDetailPlanner(source),before=plan(parent,view);
  assert.ok(before);
  source.tiles[0].latitude=0;source.tiles[0].key='corrupted';source.tiles.length=0;
  assert.throws(()=>{before.tiles[0].tile.bounds.latMin=90;},TypeError);
  assert.throws(()=>{before.tiles[0].entry.file='bad';},TypeError);
  before.tiles.length=0;
  assert.ok(plan(parent,view).tiles.length>0);
  assert.equal(plan(parent,{...view,height:20001}),null);
});

test('stationary frames never reread prepared catalog entries',()=>{
  let reads=0;
  const original=entryFor(46.5,9.5,12),entry={...original};
  Object.defineProperty(entry,'latitude',{enumerable:true,get(){reads++;return original.latitude;}});
  const source=catalog(entry),view={latitude:46.5,longitude:9.5,height:3000};
  const plan=createPlanetDetailPlanner(source),preparedReads=reads;
  assert.ok(preparedReads>0);
  for(let i=0;i<120;i++)assert.deepEqual(plan(parent,view),planPlanetDetail(parent,view,catalog(original)));
  assert.equal(reads,preparedReads);
  for(let i=0;i<120;i++)planPlanetDetail(parent,view,source);
  assert.equal(reads-preparedReads,120);
});

test('prepared planner validates the copied getter values, not a different prior read',()=>{
  let reads=0;
  const entry=entryFor(46.5,9.5,12);
  Object.defineProperty(entry,'latitude',{enumerable:true,get(){return reads++===0?46.5:NaN;}});
  const plan=createPlanetDetailPlanner(catalog(entry));
  assert.equal(reads,1);
  assert.equal(plan(parent,{latitude:46.5,longitude:9.5,height:3000}).tiles[0].entry.latitude,46.5);
  assert.throws(()=>createPlanetDetailPlanner(catalog({...entry})),/finite/);
});

function entryFor(lat, lon, zoom, extra = {}) {
  const tile = worldcoverOutputTileAt(lat, lon, zoom);
  return {
    latitude: lat,
    longitude: lon,
    zoom,
    key: tile.key,
    file: `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`,
    bytes: 100,
    sha256: 'a'.repeat(64),
    ...extra,
  };
}

function catalog(...entries) {
  return { tiles: entries };
}

test('center outside prepared tile still keeps neighboring visible detail', () => {
  const prepared = worldcoverOutputTileAt(46.5, 9.5, 12);
  const step = 180 / 2 ** 12;
  const view = {
    latitude: 0.5 * (prepared.bounds.latMin + prepared.bounds.latMax),
    longitude: prepared.bounds.lonMin - 0.25 * step,
    height: 3000,
  };
  assert.notEqual(
    worldcoverOutputTileAt(view.latitude, view.longitude, 12).key,
    prepared.key,
    'fixture must place center outside the prepared tile (old planner fails here)',
  );
  const plan = planPlanetDetail(parent, view, catalog(entryFor(46.5, 9.5, 12)));
  assert.ok(plan);
  assert.equal(plan.zoom, 12);
  assert.equal(plan.width, 1024);
  assert.equal(plan.height, 1024);
  assert.equal(plan.parentPlan, parent);
  assert.equal(plan.tiles.length, 1);
  assert.equal(plan.tiles[0].tile.key, prepared.key);
  assert.equal(plan.tiles[0].entry.key, prepared.key);
  assert.ok(plan.bounds.lonMin <= prepared.bounds.lonMin);
  assert.ok(plan.bounds.lonMax > prepared.bounds.lonMin,
    'the visible part of the neighboring source must remain resident, not necessarily its entire tile');
});

test('coarse parent plus fine child overlap sort coarse to fine', () => {
  const fine = entryFor(46.5, 9.5, 12);
  const coarse = entryFor(46.5, 9.5, 10);
  const plan = planPlanetDetail(parent,
    { latitude: 46.5, longitude: 9.5, height: 2000 },
    catalog(fine, coarse));
  assert.ok(plan);
  assert.deepEqual(plan.tiles.map(item => item.tile.zoom), [10, 12]);
  assert.equal(plan.tiles[0].entry.key, coarse.key);
  assert.equal(plan.tiles[1].entry.key, fine.key);
});

test('wide footprint forces coarser selected window zoom', () => {
  const fine = entryFor(46.5, 9.5, 12);
  const mid = entryFor(46.5, 9.5, 10);
  // Larger than the snapped zoom12 2x2 window, inside the zoom10 window.
  const view = {
    latitude: 46.5,
    longitude: 9.5,
    height: 5000,
    footprintBounds: {
      latMin: 46.44,
      latMax: 46.55,
      lonMin: 9.44,
      lonMax: 9.55,
    },
  };
  const plan = planPlanetDetail(parent, view, catalog(fine, mid));
  assert.ok(plan);
  assert.equal(plan.zoom, 10);
  assert.ok(plan.bounds.latMin <= view.footprintBounds.latMin);
  assert.ok(plan.bounds.latMax >= view.footprintBounds.latMax);
  assert.ok(plan.tiles.every(item => item.tile.zoom <= 10));
  assert.equal(plan.tiles.length, 1);
  assert.equal(plan.tiles[0].entry.key, mid.key);
});

test('dateline-unwrapped footprint admits wrapping window', () => {
  const tile = worldcoverOutputTileAt(0, 179.9, 8);
  const entry = {
    latitude: 0,
    longitude: 179.9,
    zoom: 8,
    key: tile.key,
    file: `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`,
    bytes: 1,
    sha256: 'b'.repeat(64),
  };
  const view = {
    latitude: 0,
    longitude: 179.9,
    height: 1000,
    footprintBounds: { latMin: -0.2, latMax: 0.2, lonMin: 179.5, lonMax: 180.5 },
  };
  const plan = planPlanetDetail(parent, view, catalog(entry));
  assert.ok(plan);
  assert.ok(plan.bounds.lonMax > 180 || plan.bounds.lonMin < -180
    || plan.tiles.some(item => item.tile.key === tile.key));
  assert.equal(plan.tiles[0].tile.key, tile.key);
});

test('absent prepared coverage and invalid height return null', () => {
  const local = catalog(entryFor(46.5, 9.5, 12));
  assert.equal(planPlanetDetail(parent,
    { latitude: 0, longitude: 0, height: 1000 }, local), null);
  assert.equal(planPlanetDetail(parent,
    { latitude: 46.5, longitude: 9.5, height: 20001 }, local), null);
  assert.equal(planPlanetDetail(parent,
    { latitude: 46.5, longitude: 9.5, height: -1 }, local), null);
  assert.equal(planPlanetDetail(parent,
    { latitude: 46.5, longitude: 9.5, height: Number.NaN }, local), null);
  assert.equal(planPlanetDetail(parent,
    { latitude: 46.5, longitude: 9.5, height: 1000 }, catalog()), null);
});

test('layer budget falls back coarser; catalog budget and malformed keys throw', () => {
  const interest = { latitude: 0, longitude: 0, height: 1000 };
  // Fill each 2x2 window at zooms 12/11/10 so zoom12 collects 9+ overlapping layers.
  const many = [];
  for (const zoom of [12, 11, 10]) {
    const step = 180 / 2 ** zoom;
    for (const dLat of [-0.25 * step, 0.75 * step]) {
      for (const dLon of [-0.25 * step, 0.75 * step]) {
        many.push(entryFor(dLat, dLon, zoom));
      }
    }
  }
  assert.equal(new Set(many.map(entry => entry.key)).size, 12);
  const atFine = planPlanetDetail(parent, interest, catalog(...many));
  assert.equal(atFine.zoom, 10, '12distinct layers exceed8; level10 retains4parents+4level11children');
  assert.equal(atFine.tiles.length, 8);
  const duplicates = Array.from({ length: 9 }, () => entryFor(0, 0, 10));
  assert.equal(planPlanetDetail(parent, interest, catalog(...duplicates)).tiles.length, 1,
    'repeated addresses are not nine distinct geometric layers');

  const oversize = Array.from({ length: 65 }, (_, i) => entryFor(0, i * 0.05, 8));
  assert.throws(() => planPlanetDetail(parent, interest, catalog(...oversize)),
    /catalog budget/i);

  const badKey = entryFor(46.5, 9.5, 12);
  badKey.key = 'imagery/12/0/0';
  assert.throws(() => planPlanetDetail(parent, interest, catalog(badKey)),
    /malformed key/i);

  const badFile = entryFor(46.5, 9.5, 12);
  badFile.file = 'tiles/12/0/0.png';
  assert.throws(() => planPlanetDetail(parent,
    { latitude: 46.5, longitude: 9.5, height: 1000 }, catalog(badFile)),
    /malformed address/i);

  assert.throws(() => planPlanetDetail(parent,
    { latitude: 91, longitude: 0, height: 1000 }, catalog(entryFor(0, 0, 8))),
    RangeError);
  assert.throws(() => planPlanetDetail(parent,
    { latitude: Number.NaN, longitude: 0, height: 1000 }, catalog(entryFor(0, 0, 8))),
    TypeError);
});
