import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaticByteLoader} from '../engine/assets/static-byte-loader.mjs';

const origin = 'https://air.test/';
const text = b => new TextDecoder().decode(b);
function storage() {
  const data = new Map(), opened = [];
  const cache = {
    async match(key) { return data.get(typeof key === 'string' ? key : key.url)?.clone(); },
    async put(key, response) { data.set(key, response.clone()); },
    async delete(key) { return data.delete(typeof key === 'string' ? key : key.url); },
    async keys() { return [...data.keys()].map(url => ({url})); },
  };
  return {data, cache, opened, async open(name) {opened.push(name);return cache;}};
}
const ok = (body, headers = {}) => new Response(body, {headers});

test('PNG bytes persist and revalidate like models, with cancellation forwarded and no aborted write',async()=>{
 const caches=storage(),png=new Uint8Array([137,80,78,71,13,10,26,10]);let call=0;
 const loader=createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async(url,options)=>{
  assert.ok(options.signal);if(++call===1)return ok(png,{etag:'png-v1'});
  assert.equal(options.headers.get('if-none-match'),'png-v1');return new Response(null,{status:304});
 }});
 const life=new AbortController();assert.deepEqual(new Uint8Array(await loader.load('/assets/albedo.png',{signal:life.signal})),png);
 assert.deepEqual(new Uint8Array(await loader.load('/assets/albedo.png',{signal:life.signal})),png);
 life.abort(Error('scene closed'));await assert.rejects(loader.load('/assets/albedo.png',{signal:life.signal}),/scene closed/);assert.equal(call,2);
 const abort=new AbortController(),other=storage();
 const stopped=createStaticByteLoader({baseURL:origin,cacheStorage:other,fetch:async()=>({ok:true,status:200,headers:new Headers(),async arrayBuffer(){abort.abort(Error('body stopped'));return png.buffer;}})});
 await assert.rejects(stopped.load('/assets/normal.png',{signal:abort.signal}),/body stopped/);assert.equal(other.data.size,0);
});

test('custom headers and credential variants bypass the public-byte cache without changing requests',async()=>{
  let opened=0;const calls=[];
  const loader=createStaticByteLoader({baseURL:origin,cacheStorage:{open(){opened++;throw Error('must not cache authenticated bytes');}},
    fetch:async(url,init)=>{calls.push({url,init});return ok('private');}});
  await loader.load('/assets/private.fbx',{headers:{Authorization:'test-only'}});
  await loader.load('/assets/private.fbx',{credentials:'include'});
  assert.equal(opened,0);assert.equal(calls[0].init.headers.get('authorization'),'test-only');
  assert.equal(calls[1].init.credentials,'include');
});

test('cold fetch persists decoded bytes; warm conditional304 reuses bytes; changed200 replaces', async () => {
  const caches = storage(), calls = [];
  const replies = [ok('old', {etag:'"one"','last-modified':'Mon, 09 Nov 2026 00:00:00 GMT'}),
    new Response(null, {status:304}),ok('new', {etag:'"two"'}),new Response(null, {status:304})];
  const loader = createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async (url, init) => {
    calls.push({url,init});return replies.shift();
  }});
  assert.equal(text(await loader.load('/assets/a.fbx')), 'old');
  assert.equal(text(await loader.load('/assets/a.fbx')), 'old');
  assert.equal(calls[1].init.headers.get('if-none-match'), '"one"');
  assert.equal(calls[1].init.headers.get('if-modified-since'), 'Mon, 09 Nov 2026 00:00:00 GMT');
  assert.equal(calls[0].init.cache, 'default','cold load may reuse browser HTTP cache');
  assert.equal(calls[1].init.cache, 'no-store','manual304 must not merge an unrelated HTTP-cache body');
  assert.equal(text(await loader.load('/assets/a.fbx')), 'new');
  assert.equal(text(await loader.load('/assets/a.fbx')), 'new');
  assert.equal(calls[3].init.headers.get('if-none-match'), '"two"');
  assert.equal(caches.data.size,1);assert.ok(caches.opened.every(n=>n==='air-static-bytes-v1'));
});

test('LastModified-only validator works and validatorless entries still fetch200', async () => {
  const caches=storage();let calls=0;
  const loader=createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async (url, init)=>{
    calls++;
    if(calls===1)return ok('a',{'last-modified':'yesterday'});
    if(calls===2){assert.equal(init.headers.get('if-modified-since'),'yesterday');return new Response(null,{status:304});}
    return ok('b');
  }});
  assert.equal(text(await loader.load('/assets/a')),'a');assert.equal(text(await loader.load('/assets/a')),'a');
  assert.equal(text(await loader.load('/assets/a')),'b');assert.equal(text(await loader.load('/assets/a')),'b');
  assert.equal(calls,4);
});

test('unavailable/private/quota/cache-operation failures never prevent network bytes', async () => {
  for(const cacheStorage of [null,{}, {open:async()=>{throw Error('private');}},
    {open:async()=>({keys:async()=>{throw Error('denied');}})},
    {open:async()=>({keys:async()=>[],match:async()=>{throw Error('match');}})},
  ]){
    let count=0;const loader=createStaticByteLoader({baseURL:origin,cacheStorage,fetch:async()=>{count++;return ok('network');}});
    assert.equal(text(await loader.load('/assets/a.fbx')),'network');assert.equal(count,1);
  }
  for(const method of ['put','delete']){
    const caches=storage();caches.cache[method]=async()=>{throw Error('quota');};
    const loader=createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async()=>ok('network')});
    assert.equal(text(await loader.load('/assets/a.fbx')),'network');
  }
});

test('entry/count/total bounds evict only this namespace and oversized updates remove old bytes', async () => {
  const caches=storage();let body='abc';
  const loader=createStaticByteLoader({baseURL:origin,cacheStorage:caches,maxEntryBytes:5,maxTotalBytes:6,maxEntries:2,fetch:async()=>ok(body,{etag:'v'})});
  for(const n of ['a','b','c'])await loader.load('/assets/'+n);
  assert.equal(caches.data.size,2);assert.ok(!caches.data.has(origin+'assets/a'));
  body='12345';await loader.load('/assets/d');assert.equal(caches.data.size,1);
  body='123456';await loader.load('/assets/d');assert.equal(caches.data.size,0);
  assert.ok(caches.opened.every(n=>n==='air-static-bytes-v1'));
  const disabled=createStaticByteLoader({baseURL:origin,cacheStorage:{open:()=>assert.fail('disabled')},maxEntries:0,fetch:async()=>ok('x')});
  assert.equal(text(await disabled.load('/assets/a')),'x');
});

test('decoded gzip body is materialized without encoding and with original raw length retained', async () => {
  const caches=storage();let call=0;
  const loader=createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async()=>++call===1
    ?ok('already decoded payload',{'content-encoding':'gzip','content-length':'9','content-type':'application/octet-stream',etag:'gzip-v1'})
    :new Response(null,{status:304})});
  assert.equal(text(await loader.load('/assets/model.fbx')),'already decoded payload');
  const stored=caches.data.get(origin+'assets/model.fbx');
  assert.equal(stored.headers.get('content-encoding'),null);assert.equal(stored.headers.get('content-length'),'23');
  assert.equal(stored.headers.get('x-air-raw-content-length'),'9');assert.equal(stored.headers.get('content-type'),'application/octet-stream');
  assert.equal(text(await loader.load('/assets/model.fbx')),'already decoded payload');
});

test('external/nonasset/protocol/credential URLs bypass caching and use plainfetch', async () => {
  const calls=[];const loader=createStaticByteLoader({baseURL:origin,cacheStorage:{open:()=>assert.fail('ineligible')},fetch:async(...args)=>{calls.push(args);return ok('plain');}});
  for(const url of ['https://other.test/assets/a.fbx','/api/a.fbx','/assets/../private/a','data:text/plain,hi',
    'https://user:pass@air.test/assets/a','/assets/a%2fb'])assert.equal(text(await loader.load(url)),'plain');
  assert.ok(calls.every(args=>args.length===1));
});

test('network/HTTP errors never return stale cache and unsolicited304 rejects', async () => {
  const caches=storage();let call=0;
  const loader=createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async()=>{
    if(++call===1)return ok('cached',{etag:'v'});
    if(call===2)throw Error('offline');return new Response(null,{status:503});
  }});
  await loader.load('/assets/a');await assert.rejects(loader.load('/assets/a'),/offline/);
  await assert.rejects(loader.load('/assets/a'),/503/);
  const bad=createStaticByteLoader({baseURL:origin,cacheStorage:storage(),fetch:async()=>new Response(null,{status:304})});
  await assert.rejects(bad.load('/assets/a'),/304/);
});

test('no-store responses and redirected external responses are not persisted', async () => {
  for(const response of [ok('private',{'cache-control':'no-store'}),Object.defineProperty(ok('external'),'url',{value:'https://other.test/assets/a'})]){
    const caches=storage();const loader=createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async()=>response});
    await loader.load('/assets/a');assert.equal(caches.data.size,0);
  }
});

test('fresh loader reuses persistent bytes and count limit applies independently of byte limit', async () => {
  const caches=storage();
  const first=createStaticByteLoader({baseURL:origin,cacheStorage:caches,maxEntries:2,maxTotalBytes:100,fetch:async()=>ok('x',{etag:'v'})});
  for(const n of ['a','b','c'])await first.load('/assets/'+n);
  assert.equal(caches.data.size,2);assert.ok(!caches.data.has(origin+'assets/a'));
  const fresh=createStaticByteLoader({baseURL:origin,cacheStorage:caches,fetch:async(url,init)=>{
    assert.equal(init.headers.get('if-none-match'),'v');return new Response(null,{status:304});
  }});
  assert.equal(text(await fresh.load('/assets/c')),'x');
});
