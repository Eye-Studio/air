import test from 'node:test';
import assert from 'node:assert/strict';
import { createTiledRelief } from '../engine/terrain/tiled-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
function bytes({ x, y }) {
  return encodeReliefTile({ x, y, northPole: 100, southPole: -100,
    values: new Float32Array(TILE_SIZE * TILE_SIZE).fill(x + y) });
}
test('whole-planet addressing uses bounded LRU residency, not a globe-sized allocation', async () => {
  const source = createTiledRelief({ loadTile: async address => bytes(address), maxResident: 2 });
  for (const [lat, lon] of [[46,9], [0,0], [-60,120], [0,179.99], [0,-180], [90,0], [-90,50]]) {
    assert.ok(Number.isFinite(await source.sampleHeight(lat, lon)));
    assert.ok(source.stats().resident <= 2);
  }
  const before = source.stats().reads;
  await source.sampleHeight(-90,50); assert.equal(source.stats().reads, before);
  source.dispose(); assert.equal(source.stats().resident, 0);
  await assert.rejects(source.sampleHeight(0,0), /disposed/);
});
test('cancelling one observer cannot release an unsettled shared underlying job slot', async () => {
  let finish, seenSignal;
  const source = createTiledRelief({ loadTile: (address, {signal}) => {
    seenSignal = signal; return new Promise(resolve => { finish = () => resolve(bytes(address)); });
  } });
  const controller = new AbortController();
  const first = source.sampleHeight(0,0,{signal:controller.signal});
  const second = source.sampleHeight(0,1);
  await Promise.resolve(); controller.abort(Error('cancel one observer'));
  await assert.rejects(first, /cancel one/);
  assert.equal(source.stats().pending, 1); assert.equal(seenSignal.aborted, false);
  await assert.rejects(source.sampleHeight(20,20), /in-flight tile budget/);
  finish(); assert.equal(await second, 54); assert.equal(source.stats().reads, 1);
  source.dispose();
});
test('wrong geographic payload and corrupt bytes never become resident; pre-abort does no IO', async () => {
  for (const loadTile of [async () => new Uint8Array(2), async () => bytes({x:0,y:0})]) {
    const source = createTiledRelief({ loadTile });
    await assert.rejects(source.sampleHeight(0,0), /bytes|wrong geographic/);
    assert.equal(source.stats().resident, 0); assert.equal(source.stats().pending, 0);
    source.dispose();
  }
  const source = createTiledRelief({loadTile:()=>{throw Error('must not load');}});
  const controller = new AbortController(); controller.abort(Error('already cancelled'));
  await assert.rejects(source.sampleHeight(0,0,{signal:controller.signal}), /already cancelled/);
  assert.equal(source.stats().reads, 0); source.dispose();
});

test('dispose rejects observers but does not pretend an uncooperative IO operation retired', async () => {
  let finish;
  const source = createTiledRelief({loadTile:address=>new Promise(resolve=>{
    finish=()=>resolve(bytes(address));
  })});
  const observing=source.sampleHeight(0,0);
  await Promise.resolve(); source.dispose();
  await assert.rejects(observing,/disposed/);
  assert.equal(source.stats().pending,1);
  finish();
  while(source.stats().pending)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(source.stats().resident,0);
});
