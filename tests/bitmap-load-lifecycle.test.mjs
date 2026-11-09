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
  return {api:window.EngineWebGPUTextures,bitmap,timers,events,context,
    requestSignal:()=>requestSignal,expire(){for(const fn of [...timers])fn();},
    load:(extra={})=>window.EngineWebGPUTextures.loadBitmap({limits:{maxTextureDimension2D:4096}},
      options.resize??(async value=>value),'asset.png','Test',{timeoutMs:100,...extra})};
}

test('successful bitmap load reports phases and removes its deadline',async()=>{
  const f=fixture();assert.equal(await f.load(),f.bitmap);
  assert.equal(f.bitmap.closed,0);assert.equal(f.timers.size,0);
  assert.deepEqual(f.events.map(value=>value.split(': ').at(-1)),['fetch','body','decode','resize','ready']);
});

test('texture loading uses persistent byte owner and retains the decode/lifetime pipeline',async()=>{
 const blob={type:'image/png'},f=fixture({fetch:()=>assert.fail('must use asset owner'),decode:value=>{assert.equal(value,blob);return Promise.resolve(f.bitmap);}});
 let signal;f.context.window.EngineStaticAssets={async loadBlob(url,options){assert.equal(url,'asset.png');signal=options.signal;return blob;}};
 assert.equal(await f.load(),f.bitmap);assert.equal(signal.aborted,false);assert.equal(f.timers.size,0);
 const pending=deferred(),g=fixture();g.context.window.EngineStaticAssets={loadBlob(url,options){signal=options.signal;return pending.promise;}};
 const loading=g.load();await tick();const rejected=assert.rejects(loading,/timed out during fetch/);g.expire();await rejected;assert.equal(signal.aborted,true);pending.resolve(blob);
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

test('required SVG atlas rasterizes through an image and canvas if bitmap SVG decode is unsupported',async()=>{
  const f=fixture({fetch:async()=>({ok:true,blob:async()=>({type:'image/svg+xml'})}),decode:async()=>{throw Error('SVG bitmap unsupported');}});
  let draws=0,revokes=0;const canvas={getContext:()=>({drawImage(){draws++;}})};
  f.context.document={createElement:tag=>{assert.equal(tag,'canvas');return canvas;}};
  f.context.URL={createObjectURL:()=> 'blob:test',revokeObjectURL:()=>revokes++};
  f.context.Image=class{naturalWidth=128;naturalHeight=16;set src(value){if(value)queueMicrotask(()=>this.onload?.());}};
  const loaded=await f.load({required:true});
  assert.equal(loaded,canvas);assert.equal(draws,1);assert.equal(revokes,1);
  assert.equal(canvas.width,128);assert.equal(canvas.height,16);assert.equal(f.timers.size,0);
  assert.ok(f.events.some(v=>v.includes('svg-raster')));loaded.close();assert.equal(canvas.width,1);
});

test('SVG image decoding obeys cancellation and revokes its object URL',async()=>{
  const f=fixture({fetch:async()=>({ok:true,blob:async()=>({type:'image/svg+xml'})}),decode:async()=>{throw Error('SVG bitmap unsupported');}});
  let revokes=0,image;f.context.document={};
  f.context.URL={createObjectURL:()=> 'blob:test',revokeObjectURL:()=>revokes++};
  f.context.Image=class{constructor(){image=this;}set src(value){}};
  const controller=new AbortController(),pending=f.load({required:true,signal:controller.signal});await tick();
  const reason=Error('Left forest'),rejected=assert.rejects(pending,error=>error===reason);controller.abort(reason);await rejected;await tick();
  assert.equal(revokes,1);assert.equal(image.onload,null);assert.equal(image.onerror,null);assert.equal(f.timers.size,0);
});

test('required atlas reports HTTP/decode failures rather than disguising them as absent optional textures',async()=>{
  const missing=fixture({fetch:async()=>({ok:false,status:404})});
  await assert.rejects(missing.load({required:true}),/HTTP 404/);
  const bad=fixture({decode:async()=>{throw Error('bad raster');}});
  await assert.rejects(bad.load({required:true}),error=>/Test texture failed during decode: asset.png/.test(error.message)&&error.cause.message==='bad raster');
  assert.equal(bad.timers.size,0);assert.equal(missing.timers.size,0);
});
