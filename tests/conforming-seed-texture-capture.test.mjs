import test from 'node:test';
import assert from 'node:assert/strict';
import {createConformingSeedTextureCapture} from '../tools/helpers/conforming-seed-texture-capture.mjs';

function fixture({failMap=-1,holdMap=-1}={}){
  const textures=[],buffers=[],events=[];let release;
  const held=new Promise(resolve=>{release=resolve;});
  const device={createTexture(d){assert.equal(this,device);const texture={d,destroy(){throw Error('Borrowed texture destroyed');}};textures.push(texture);return texture;},
    createBuffer(d){const index=buffers.length,bytes=new Uint8Array(d.size).fill(index+1);
      const buffer={bytes,mapState:'unmapped',destroyed:0,async mapAsync(){events.push('map'+index);
        if(index===holdMap)await held;if(index===failMap)throw Error('map failure');this.mapState='mapped';},
        getMappedRange(){assert.equal(this.mapState,'mapped');return bytes.buffer;},
        unmap(){events.push('unmap'+index);this.mapState='unmapped';},destroy(){events.push('destroy'+index);this.destroyed++;}};
      buffers.push(buffer);return buffer;},
    createCommandEncoder(){return {copyTextureToBuffer(a,b,c){events.push([a,b,c]);},finish(){return {};}};},
    queue:{submit(){events.push('submit');},async onSubmittedWorkDone(){events.push('fence');}}};
  const owner=createConformingSeedTextureCapture({width:3,height:2}),proxy=owner.wrap(device);
  const seed=(name,extra={})=>proxy.createTexture({label:'raster-seed-0-'+name,size:[3,2],format:name==='hit'?'rgba32float':'rgba16float',usage:20,...extra});
  return {owner,proxy,device,seed,textures,buffers,events,release};
}

test('exact seed labels add COPY_SRC; unrelated descriptors pass unchanged with native receiver',()=>{
  const f=fixture(),d={label:'raster-seed-1-hit',usage:20};assert.equal(f.proxy.createTexture(d).d,d);
  for(const name of ['hit','albedo','material'])assert.equal(f.seed(name).d.usage,21);
  assert.throws(()=>f.seed('hit'),/Duplicate/);
});

test('strict format/extent/usage/sample admission before creating observed textures',()=>{
  for(const bad of [{format:'rgba16float'},{size:[4,2]},{size:[3,2,2]},{usage:21},{mipLevelCount:2},{sampleCount:4},{dimension:'3d'}]){
    const f=fixture();assert.throws(()=>f.seed('hit',bad));assert.equal(f.textures.length,0);
  }
  assert.throws(()=>createConformingSeedTextureCapture({width:4096,height:4096}),/byte cap/);
  assert.throws(()=>createConformingSeedTextureCapture({width:NaN}));
});

test('three padded streams copied into owned bytes; close never destroys borrowed textures',async()=>{
  const f=fixture();for(const n of ['hit','albedo','material'])f.seed(n);
  const result=await f.owner.capture();assert.equal(result.length,3);
  for(const [i,x]of result.entries()){
    assert.equal(x.bytesPerRow,256);assert.equal(x.raw.length,512);assert.equal(x.raw[0],i+1);
    f.buffers[i].bytes.fill(0);assert.equal(x.raw[0],i+1);assert.equal(f.buffers[i].destroyed,1);
  }
  assert.ok(Object.isFrozen(result)&&Object.isFrozen(result[0]));
  assert.throws(()=>f.owner.capture(),/lifecycle/);
  await f.owner.close();await f.owner.close();assert.equal(f.textures.length,3);
  assert.throws(()=>f.seed('hit'),/closed/);
});

test('all maps settle before failure cleanup and close waits for pending readback',async()=>{
  const f=fixture({failMap:0,holdMap:2});for(const n of ['hit','albedo','material'])f.seed(n);
  const request=f.owner.capture(),rejected=assert.rejects(request,/map failure/);
  let closed=false;const closing=f.owner.close().then(()=>{closed=true;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);
  assert.ok(f.buffers.every(b=>b.destroyed===0));f.release();await rejected;await closing;
  assert.ok(f.buffers.every(b=>b.destroyed===1));assert.ok(f.events.indexOf('fence')<f.events.indexOf('destroy0'));
});

test('missing textures rejects without readback allocation, second wrap rejects',async()=>{
  const f=fixture();f.seed('hit');assert.throws(()=>f.owner.capture(),/three seed/);assert.equal(f.buffers.length,0);
  assert.throws(()=>f.owner.wrap(f.device),/lifecycle/);await f.owner.close();
});
