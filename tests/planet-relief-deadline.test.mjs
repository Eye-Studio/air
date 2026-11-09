import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { loadGlobalRelief } from '../engine/terrain/planet-relief-stream.mjs';

const root = new URL('../assets/world/terrain/global/', import.meta.url);
const overview = readFileSync(new URL('relief-10min.airdem', root));
const fineAvailable = existsSync(new URL('tiles-60s/manifest.json', root));
const options = { radius: 6371000, detail: { lat: 46.5, lon: 9.5 } };
const response = url => new Response(readFileSync(new URL(`..${url}`, import.meta.url)));

test('slow verified overview does not consume fine detail deadline or leave an overview timer alive',
  { skip: !fineAvailable && 'Permanent fine assets absent' }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const signals = [], parent = new AbortController(); let digests = 0;
    const result = await loadGlobalRelief({ ...options, signal: parent.signal,
      crypto: { subtle: { async digest(...args) {
        if (++digests === 1) t.mock.timers.tick(29000);
        return webcrypto.subtle.digest(...args);
      } } }, fetch: async (url, { signal }) => {
        signals.push(signal);
        if (url.endsWith('manifest.json')) {
          // Total elapsed exceeds 30s, but fine has used only 2s of its own.
          t.mock.timers.tick(2000); assert.equal(signal.aborted, false);
        }
        return response(url);
      } });
    assert.equal(signals.length, 6); assert.match(result.source, /60 arcsecond/);
    assert.notEqual(signals[0], signals[1]); assert.ok(signals.every(s => !s.aborted));
    t.mock.timers.tick(60000); parent.abort(Error('after completed load'));
    assert.ok(signals.every(s => !s.aborted), 'Finished phases remove timers and parent listeners');
  });

test('fine detail still owns an independent 30s deadline with the correct phase reason', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = loadGlobalRelief({ ...options, crypto: webcrypto, fetch: async (url, { signal }) => {
    if (url.endsWith('.airdem')) return new Response(overview);
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      t.mock.timers.tick(30000);
    });
  } });
  await assert.rejects(pending, error => error.message === 'Fine relief deadline');
});

test('overview body cancellation preserves the original reason, cancels reader and releases its lock', async () => {
  const parent = new AbortController(), reason = Error('scene replaced during overview');
  let cancelled, released = false, reads = 0;
  const reader = { async read() { reads++; parent.abort(reason); return { done: true }; },
    async cancel(error) { cancelled = error; }, releaseLock() { released = true; } };
  await assert.rejects(loadGlobalRelief({ radius: options.radius, signal: parent.signal,
    fetch: async () => ({ ok: true, headers: { get: () => null }, body: { getReader: () => reader } }) }),
  error => error === reason);
  assert.equal(reads, 1); assert.equal(cancelled, reason); assert.equal(released, true);
});

test('overview deadline reason survives a transport AbortError rather than becoming generic incomplete/cancelled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); let captured;
  const pending = loadGlobalRelief({ radius: options.radius, fetch: async (_, { signal }) => {
    captured = signal;
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('transport aborted', 'AbortError')), { once: true });
      t.mock.timers.tick(30000);
    });
  } });
  await assert.rejects(pending, error => error === captured.reason && error.message === 'Global relief deadline');
});

test('pre-aborted input performs no fetch; cancellation during hash or fine fetch cannot publish', async () => {
  const before = new AbortController(), reason = { scene: 'cancelled' }; before.abort(reason);
  await assert.rejects(loadGlobalRelief({ radius: options.radius, signal: before.signal,
    fetch() { assert.fail('Pre-aborted load must not fetch'); } }), error => error === reason);
  const hashing = new AbortController(), hashReason = Error('cancelled during digest');
  await assert.rejects(loadGlobalRelief({ radius: options.radius, signal: hashing.signal,
    fetch: async () => new Response(overview), crypto: { subtle: { async digest() {
      hashing.abort(hashReason); throw Error('generic digest interruption');
    } } } }), error => error === hashReason);
  const fine = new AbortController(), fineReason = Error('scene replaced during fine');
  await assert.rejects(loadGlobalRelief({ ...options, signal: fine.signal, crypto: webcrypto,
    fetch: async url => {
      if (url.endsWith('.airdem')) return new Response(overview);
      fine.abort(fineReason); throw new DOMException('generic detail abort', 'AbortError');
    } }), error => error === fineReason);
});

test('verified overview can advance beyond30s without stalling, including decoded gzip length',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let offset=0,cancelled=false,released=false,captured;
  const reader={async read(){
    if(offset===overview.length)return{done:true};
    t.mock.timers.tick(15000);
    const value=overview.subarray(offset,offset+1024*1024);offset+=value.length;return{done:false,value};
  },async cancel(){cancelled=true;},releaseLock(){released=true;}};
  const result=await loadGlobalRelief({radius:6371000,crypto:webcrypto,fetch:async(url,options)=>{
    captured=options;return{ok:true,headers:new Headers({'content-length':'1234','content-encoding':'gzip'}),body:{getReader:()=>reader}};
  }});
  assert.ok(result.overview);assert.equal(offset,overview.length);assert.equal(captured.priority,'high');
  assert.equal(captured.signal.aborted,false);assert.equal(cancelled,false);assert.equal(released,true);
  t.mock.timers.tick(180000);assert.equal(captured.signal.aborted,false,'completed load removes both timers');
});

test('progress cannot extend overview beyond its absolute180s cap',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let captured,offset=0,cancelled;
  const reader={async read(){t.mock.timers.tick(20000);const value=overview.subarray(offset,++offset);return{done:false,value};},
    async cancel(reason){cancelled=reason;},releaseLock(){}};
  await assert.rejects(loadGlobalRelief({radius:6371000,crypto:webcrypto,fetch:async(url,{signal})=>{
    captured=signal;return{ok:true,headers:new Headers(),body:{getReader:()=>reader}};
  }}),error=>error===captured.reason&&error.message==='Global relief total deadline');
  assert.equal(offset,9,'abort is checked after every read, even when a custom transport ignores cancellation');
  assert.equal(cancelled,captured.reason);
});

test('empty response chunks cannot renew the inactivity deadline',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let captured;
  const reader={async read(){t.mock.timers.tick(15000);if(captured.aborted)throw captured.reason;return{done:false,value:new Uint8Array()};},async cancel(){},releaseLock(){}};
  await assert.rejects(loadGlobalRelief({radius:6371000,fetch:async(url,{signal})=>{
    captured=signal;return{ok:true,headers:new Headers(),body:{getReader:()=>reader}};
  }}),/Global relief deadline/);
});

for(const fault of ['truncated','oversized','corrupt'])test(`compressed response keeps decoded ${fault} protection`,async()=>{
  const bytes=fault==='truncated'?overview.subarray(0,overview.length-1)
    :fault==='oversized'?new Uint8Array(overview.length+1):Buffer.from(overview);
  if(fault==='corrupt')bytes[bytes.length-1]^=1;
  await assert.rejects(loadGlobalRelief({radius:6371000,crypto:webcrypto,
    fetch:async()=>new Response(bytes,{headers:{'content-encoding':'gzip','content-length':'42'}})}),
  new RegExp(fault==='truncated'?'incomplete transfer':fault==='oversized'?'transfer budget':'integrity'));
});
