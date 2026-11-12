import test from 'node:test';
import assert from 'node:assert/strict';
import {createAerialEligibilityCapture} from '../tools/helpers/aerial-eligibility-capture.mjs';
function fixture({mapFail=false,saveFail=false}={}){
  const events=[],buffers=[],saved=new Map(),textures=[];
  const device={
    createTexture(desc){textures.push(desc);return {createView(view){return {view};},destroy(){assert.ok(this.createView);}};},
    createBindGroup(desc){return {desc};},
    createCommandEncoder(){return {beginComputePass(desc){return {setBindGroup(){events.push('group');},end(){events.push('end');}};},
      copyTextureToBuffer(...args){events.push('copy');assert.equal(args[0].texture!==undefined,true);}};},
    createBuffer(desc){const b={mapState:'unmapped',destroyed:false,bytes:new ArrayBuffer(desc.size),
      async mapAsync(){if(mapFail)throw Error('map failed');this.mapState='mapped';},
      getMappedRange(){return this.bytes;},unmap(){assert.equal(this.mapState,'mapped');this.mapState='unmapped';},
      destroy(){this.destroyed=true;}};buffers.push(b);return b;},
  };
  const api=createAerialEligibilityCapture({device,save:async(n,b)=>{if(saveFail)throw Error('save failed');saved.set(n,b);},
    GPUBufferUsage:{COPY_DST:1,MAP_READ:2},GPUTextureUsage:{STORAGE_BINDING:4,COPY_SRC:8},GPUMapMode:{READ:1}});
  function group(width=17,height=5,format='rgba32float'){
    const records=[{format,size:[width,height]}, {format:'rgba16float',size:[width,height]},
      {format:'rgba32float',label:'aerial-field-transfer',size:[2*Math.ceil(width/2),Math.ceil(height/2)]}];
    const entries=records.map((r,i)=>({binding:[0,2,10][i],resource:api.createTexture({...r,usage:4}).createView()}));
    return api.createBindGroup({entries});
  }
  function produce(g=group()){
    const e=api.createCommandEncoder(),p=e.beginComputePass({label:'aerial-field-produce'});p.setBindGroup(1,g);p.end();
  }
  return {api,events,buffers,saved,textures,group,produce};
}

test('unarmed forwarding allocates no readbacks; armed copies follow real end with padded detached records',async()=>{
  const f=fixture(),g=f.group();f.produce(g);assert.equal(f.buffers.length,0);assert.deepEqual(f.events,['group','end']);
  assert.ok(f.textures.every(d=>d.usage===12));
  f.api.arm('odd');f.produce(g);assert.deepEqual(f.events.slice(-4),['end','copy','copy','copy']);
  assert.equal(f.buffers.length,3);
  const result=await f.api.afterSubmit();
  assert.deepEqual(result.bytesPerRow,{hit0:512,hit2:256,field:512});
  assert.equal(result.width,17);assert.equal(result.height,5);assert.equal(result.fieldWidth,18);assert.equal(result.fieldHeight,3);
  assert.equal(f.saved.size,4);assert.equal(f.saved.get('eligibility-odd-hit0.bin').length,512*5);
  f.buffers[0].bytes=new ArrayBuffer(1);assert.equal(f.saved.get('eligibility-odd-hit0.bin').length,2560);
  assert.ok(f.buffers.every(b=>b.destroyed&&b.mapState==='unmapped'));f.api.dispose();
});

test('exact production dimensions and no hidden retry',async()=>{
  const f=fixture();f.api.arm('real');f.produce(f.group(512,320));const r=await f.api.afterSubmit();
  assert.deepEqual(r.bytesPerRow,{hit0:8192,hit2:4096,field:8192});assert.equal(r.fieldHeight,160);
  await assert.rejects(f.api.afterSubmit(),/No armed/);f.api.dispose();
});

test('missing, invalid and duplicate producer fail closed and dispose readbacks',async()=>{
  const missing=fixture();missing.api.arm('missing');await assert.rejects(missing.api.afterSubmit(),/Missing producer/);missing.api.dispose();
  const bad=fixture();bad.api.arm('bad');assert.throws(()=>bad.produce(bad.group(17,5,'rgba16float')));
  await assert.rejects(bad.api.afterSubmit());assert.equal(bad.buffers.length,0);bad.api.dispose();
  const noGroup=fixture();noGroup.api.arm('group');assert.throws(()=>noGroup.produce({}),/Recognized/);await assert.rejects(noGroup.api.afterSubmit());
  const dup=fixture(),g=dup.group();dup.api.arm('dup');dup.produce(g);assert.throws(()=>dup.produce(g),/Duplicate/);
  await assert.rejects(dup.api.afterSubmit(),/Duplicate/);assert.ok(dup.buffers.every(b=>b.destroyed));
});

test('map/save failure preserves errors and destroys every private buffer',async()=>{
  for(const option of [{mapFail:true},{saveFail:true}]){
    const f=fixture(option);f.api.arm('failure');f.produce();await assert.rejects(f.api.afterSubmit(),/failed/);
    assert.ok(f.buffers.every(b=>b.destroyed&&b.mapState==='unmapped'));assert.equal(f.buffers.length,3);f.api.dispose();
  }
  const f=fixture();f.api.arm('abandoned');f.produce();f.api.dispose();assert.ok(f.buffers.every(b=>b.destroyed));
});
