import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(options={}){
  const timers=new Set(),events=[],window={};let requestSignal;
  const bitmap={closed:0,close(){this.closed++;}};
  const context={window,AbortController,Uint8Array,Math,
    setTimeout(fn){timers.add(fn);return fn;},clearTimeout(fn){timers.delete(fn);},
    console:{info(...values){events.push(values.join(' '));},warn(...values){events.push(values.join(' '));}},
    fetch:async(url,request)=>{requestSignal=request.signal;return options.fetch?options.fetch(request.signal,url):{ok:true,blob:async()=>({})};},
    createImageBitmap:blob=>options.decode?options.decode(blob):Promise.resolve(bitmap)};
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/mipmap.js',import.meta.url),'utf8'),context);
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-textures.js',import.meta.url),'utf8'),context);
  return {api:window.EngineWebGPUTextures,bitmap,timers,events,
    requestSignal:()=>requestSignal,expire(){for(const fn of [...timers])fn();},
    load:(extra={})=>window.EngineWebGPUTextures.loadBitmap({limits:{maxTextureDimension2D:4096}},
      options.resize??(async value=>value),'asset.png','Test',{timeoutMs:100,...extra})};
}

test('successful bitmap load reports phases and removes its deadline',async()=>{
  const f=fixture();assert.equal(await f.load(),f.bitmap);
  assert.equal(f.bitmap.closed,0);assert.equal(f.timers.size,0);
  assert.deepEqual(f.events.map(value=>value.split(': ').at(-1)),['fetch','body','decode','resize','ready']);
});

for(const phase of ['fetch','body','decode','resize'])test(`deadline bounds ${phase} without returning a placeholder`,async()=>{
  const gate=deferred();let bitmap={closed:0,close(){this.closed++;}};
  const f=fixture({
    fetch:phase==='fetch'?()=>gate.promise:()=>Promise.resolve({ok:true,blob:()=>phase==='body'?gate.promise:Promise.resolve({})}),
    decode:()=>phase==='decode'?gate.promise:Promise.resolve(bitmap),
    resize:value=>phase==='resize'?gate.promise:Promise.resolve(value),
  });
  const pending=f.load();await tick();
  const rejected=assert.rejects(pending,new RegExp('timed out during '+phase));f.expire();await rejected;
  assert.equal(f.requestSignal().aborted,true);assert.equal(f.timers.size,0);
  if(phase==='decode'||phase==='resize'){
    gate.resolve(bitmap);await tick();assert.equal(bitmap.closed,1,'late bitmap must be closed');
  }else{
    gate.resolve(phase==='fetch'?{ok:true,blob:async()=>({})}:{});await tick();
    assert.equal(bitmap.closed,0,'no bitmap is created after cancelled network work');
  }
});

test('scene cancellation reaches fetch and retains its reason during late decode',async()=>{
  const gate=deferred(),f=fixture({decode:()=>gate.promise}),controller=new AbortController();
  const pending=f.load({signal:controller.signal});await tick();
  const reason=Error('Scene closed'),rejected=assert.rejects(pending,error=>error===reason);
  controller.abort(reason);await rejected;assert.equal(f.requestSignal().reason,reason);
  gate.resolve(f.bitmap);await tick();assert.equal(f.bitmap.closed,1);assert.equal(f.timers.size,0);
});

test('pre-cancelled and malformed requests never start network work',async()=>{
  const f=fixture(),controller=new AbortController();controller.abort(Error('Already closed'));
  await assert.rejects(f.load({signal:controller.signal}),/Already closed/);
  for(const timeoutMs of [0,-1,NaN,300001,1.5])await assert.rejects(f.load({timeoutMs}),/deadline/);
  assert.equal(f.requestSignal(),undefined);assert.equal(f.timers.size,0);
});

for(const reason of [false,null])test(`cancellation preserves falsey reason ${reason}`,async()=>{
  const f=fixture({fetch:()=>new Promise(()=>{})}),controller=new AbortController();
  const pending=f.load({signal:controller.signal});
  const rejected=pending.then(()=>{throw Error('Unexpected success');},error=>assert.equal(error,reason));
  controller.abort(reason);await rejected;assert.equal(f.requestSignal().reason,reason);
  assert.equal(f.timers.size,0);
});

test('HTTP failures preserve the existing explicit optional-texture fallback',async()=>{
  let read=false;
  const f=fixture({fetch:async()=>({ok:false,status:404,blob(){read=true;return new Promise(()=>{});}})});
  assert.equal(await f.load(),null);assert.equal(f.timers.size,0);
  assert.equal(f.requestSignal().aborted,true,'unread error response must not outlive its request owner');
  assert.equal(read,false);
  assert.match(f.events.at(-1),/HTTP 404/);
});

test('failed scene texture batch closes successful siblings before rejecting and allocates no textures',async()=>{
  const controller=new AbortController(),decode=deferred();
  const completed={closed:0,close(){this.closed++;}},late={closed:0,close(){this.closed++;}};
  const f=fixture({fetch:async(_,url)=>({ok:true,blob:async()=>url}),
    decode:url=>url==='floor.png'?Promise.resolve(completed):decode.promise});
  let allocations=0;
  const pending=f.api.createWebGPUSceneTextures({createSampler(){return {};},createTexture(){allocations++;},limits:{maxTextureDimension2D:4096}},
    {labTextureURLs:{floor:'floor.png'},characterTextureURLs:{normal:'normal.png'},
      limitBitmapForTexture:async bitmap=>bitmap,signal:controller.signal});
  await tick();controller.abort(Error('Batch closed'));
  await assert.rejects(pending,/Batch closed/);
  assert.equal(completed.closed,1,'already completed sibling must be closed');
  decode.resolve(late);await tick();assert.equal(late.closed,1);assert.equal(allocations,0);
  assert.equal(f.timers.size,0);
});
