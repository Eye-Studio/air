import test from 'node:test';
import assert from 'node:assert/strict';
import {createAerialVolumeSnapshot as create} from '../tools/helpers/aerial-volume-snapshot.mjs';
function fixture({mapFail=false,saveFail=false,fieldSize=[6,2,33],uniformOffset=256,water=false,reasonCapture=false}={}){
  const events=[],readbacks=[],nativeTextures=[],saved=new Map();
  const device={
    createTexture(desc){const t={desc,destroyed:false,createView(d){assert.equal(this,t);return {d};},destroy(){this.destroyed=true;}};nativeTextures.push(t);return t;},
    createBuffer(desc){const b={size:desc.size,desc,mapState:'unmapped',destroyed:false,data:new ArrayBuffer(desc.size),
      async mapAsync(){if(mapFail)throw Error('map failed');this.mapState='mapped';},getMappedRange(){return this.data;},
      unmap(){this.mapState='unmapped';},destroy(){this.destroyed=true;}};
      if(desc.usage&16)readbacks.push(b);return b;},
    createBindGroup(desc){return {desc};},
    createCommandEncoder(){const encoder={beginComputePass(){return {setBindGroup(){},end(){events.push('end');}};},
      copyTextureToBuffer(src,dst,size){assert.ok(nativeTextures.includes(src.texture));events.push({src,dst,size});},
      copyBufferToBuffer(src,offset,dst,start,size){events.push({uniform:true,src,offset,dst,start,size});},
      finish(){assert.equal(this,encoder);return 'finished';}};return encoder;},
  };
  const api=create({device,reasonCapture,save:async(n,b)=>{if(saveFail)throw Error('save failed');saved.set(n,b);},
    GPUBufferUsage:{UNIFORM:1,COPY_SRC:2,COPY_DST:4,STORAGE:8,MAP_READ:16},GPUTextureUsage:{STORAGE_BINDING:8,COPY_SRC:32},GPUMapMode:{READ:1}});
  const texture=(format,size,label,dimension='2d')=>api.createTexture({format,size,label,dimension,usage:8});
  const h0=texture('rgba32float',[17,5]),h2=texture('rgba16float',[17,5]);
  const field=texture('rgba32float',fieldSize,'aerial-volume-transfer','3d'),bounds=texture('r32uint',[3,2],'aerial-volume-demand-bounds');
  assert.equal(field,nativeTextures[2]);
  const f=field.createView({dimension:'3d'}),bv=bounds.createView();
  const producer=api.createBindGroup({entries:[{binding:10,resource:f},{binding:11,resource:bv}]});
  const resolveDesc={entries:[0,1,2,3,5,9,10].map(binding=>({binding,resource:binding===0?h0.createView():binding===2?h2.createView():binding===10?f:{}}))};
  const resolve=api.createBindGroup(resolveDesc);assert.equal(resolveDesc.entries.length,7);
  const uniform=api.createBuffer({size:1024,usage:1});
  const waterBuffer=water?api.createBuffer({size:20*1024*1024,usage:8}):null;
  const scene=api.createBindGroup({entries:[{binding:0,resource:{buffer:uniform,offset:uniformOffset,size:496}},
    ...(water?[{binding:17,resource:{buffer:waterBuffer,offset:32,size:64}}]:[])]});
  const produce=(group=producer,sg=scene)=>{const e=api.createCommandEncoder(),p=e.beginComputePass({label:'aerial-volume-produce'});
    p.setBindGroup(0,sg);p.setBindGroup(1,group);p.end();assert.equal(e.finish(),'finished');return e;};
  const resolvePass=()=>{const e=api.createCommandEncoder(),p=e.beginComputePass({label:'aerial-volume-resolve'});
    p.setBindGroup(0,scene);p.setBindGroup(1,resolve);p.end();};
  return {api,produce,resolvePass,resolve,events,readbacks,saved,uniform,scene,producer,nativeTextures};
}
test('native identities and bound methods survive; unarmed is allocation/copy free',()=>{
  const f=fixture();f.produce();assert.equal(f.readbacks.length,0);assert.deepEqual(f.events,['end']);
  assert.ok(f.nativeTextures.every(t=>t.desc.usage===40));assert.equal(f.uniform.desc.usage,3);f.api.dispose();
});
test('snapshot copies exactly five resources after real end with padded 3D strides and UBO offset',async()=>{
  const f=fixture();f.api.arm('horizon');f.produce();assert.equal(f.events[0],'end');assert.equal(f.events.length,6);
  const fieldCopy=f.events[3];assert.deepEqual(fieldCopy.size,[6,2,33]);assert.equal(fieldCopy.dst.bytesPerRow,256);assert.equal(fieldCopy.dst.rowsPerImage,2);
  assert.equal(f.events[5].offset,256);assert.equal(f.events[5].size,496);
  const meta=await f.api.afterSubmit();assert.equal(meta.fieldDepth,33);assert.equal(meta.uniformOffset,256);
  assert.deepEqual(meta.resources.field,{width:6,height:2,depth:33,format:'rgba32float',bytesPerRow:256,rowsPerImage:2,byteLength:16896});
  assert.deepEqual(meta.resources.uniform,{byteLength:496});
  assert.equal(f.saved.size,6);assert.equal(f.saved.get('volume-snapshot-horizon-field.bin').length,256*2*33);
  assert.equal(f.saved.get('volume-snapshot-horizon-uniform.bin').length,496);assert.equal(Object.keys(meta.sha256).length,5);
  assert.ok(f.readbacks.every(b=>b.destroyed&&b.mapState==='unmapped'));
  const raw=f.saved.get('volume-snapshot-horizon-field.bin');f.readbacks[2].data=new ArrayBuffer(1);assert.equal(raw.length,16896);f.api.dispose();
});
test('missing/duplicate and unknown groups latch errors and clean all readbacks',async()=>{
  const missing=fixture();missing.api.arm('missing');await assert.rejects(missing.api.afterSubmit(),/Missing/);
  const invalid=fixture();invalid.api.arm('invalid');assert.throws(()=>invalid.produce({}),/Recognized/);await assert.rejects(invalid.api.afterSubmit());
  const duplicate=fixture();duplicate.api.arm('duplicate');duplicate.produce();assert.throws(()=>duplicate.produce(),/Duplicate/);
  await assert.rejects(duplicate.api.afterSubmit(),/Duplicate/);assert.ok(duplicate.readbacks.every(b=>b.destroyed));
  const badUniform=fixture();badUniform.scene.desc.entries[0].resource.offset=900;
  // Resource descriptors were snapshotted at bind-group creation; later mutation has no effect.
  badUniform.api.arm('owned');badUniform.produce();assert.equal((await badUniform.api.afterSubmit()).uniformOffset,256);
});
test('map/save failure and disposal clean every private resource without retries',async()=>{
  for(const options of [{mapFail:true},{saveFail:true}]){
    const f=fixture(options);f.api.arm('error');f.produce();await assert.rejects(f.api.afterSubmit(),/failed/);
    assert.equal(f.readbacks.length,5);assert.ok(f.readbacks.every(b=>b.destroyed&&b.mapState==='unmapped'));f.api.dispose();
  }
  const f=fixture();f.api.arm('discard');f.produce();f.api.dispose();assert.ok(f.readbacks.every(b=>b.destroyed));
});

test('incompatible volume dimensions and short uniform ranges reject before copies',async()=>{
  for(const options of [{fieldSize:[5,2,33]},{fieldSize:[6,3,33]},{fieldSize:[6,2,2049]},{uniformOffset:900}]){
    const f=fixture(options);f.api.arm('invalid');assert.throws(()=>f.produce());
    assert.equal(f.readbacks.length,0);assert.deepEqual(f.events,['end']);await assert.rejects(f.api.afterSubmit());f.api.dispose();
  }
});

test('optional actual water binding captures only sixteen bytes at its binding offset',async()=>{
  const f=fixture({water:true});f.api.arm('dry');f.produce();
  const copy=f.events.at(-1);assert.equal(copy.offset,32);assert.equal(copy.size,16);assert.equal(copy.src.desc.usage,10);
  const meta=await f.api.afterSubmit();assert.equal(meta.waterHeaderCaptured,true);assert.equal(meta.waterBytes,16);
  assert.deepEqual(meta.resources.water,{byteLength:16});
  assert.equal(f.saved.get('volume-snapshot-dry-water.bin').length,16);assert.equal(f.readbacks.length,6);
  assert.equal(f.saved.size,7);assert.ok(f.readbacks.every(b=>b.destroyed));f.api.dispose();
});

test('reason capture adapts only exact layouts and copies after real resolve end',async()=>{
  const f=fixture({reasonCapture:true});
  const desc={entries:[0,1,2,3,5,9,10].map(binding=>({binding,visibility:4,storageTexture:{
    format:[0,10].includes(binding)?'rgba32float':'rgba16float',access:binding===5?'write-only':'read-only',
    viewDimension:binding===10?'3d':'2d'}}))};
  const before=structuredClone(desc),adapted=f.api.adaptResolveLayout(desc);
  assert.deepEqual(desc,before);assert.equal(adapted.entries.length,8);assert.equal(adapted.entries.at(-1).binding,11);
  assert.equal(f.resolve.desc.entries.length,8);
  const wrong=structuredClone(desc);wrong.entries[0].visibility=2;assert.throws(()=>f.api.adaptResolveLayout(wrong));
  const unrelated={entries:[]};assert.equal(f.api.adaptResolveLayout(unrelated),unrelated);
  f.api.arm('reasons');f.produce();f.resolvePass();
  assert.equal(f.events.at(-2),'end');assert.deepEqual(f.events.at(-1).size,[17,5,1]);
  const meta=await f.api.afterSubmit();assert.deepEqual(meta.resources.reasons,{width:17,height:5,depth:1,format:'rgba16float',bytesPerRow:256,rowsPerImage:5,byteLength:1280});
  assert.equal(f.saved.get('volume-snapshot-reasons-reasons.bin').length,1280);assert.equal(f.readbacks.length,6);
  f.api.dispose();assert.equal(f.nativeTextures.at(-1).destroyed,true);assert.ok(f.nativeTextures.slice(0,4).every(t=>!t.destroyed));
});

test('missing or duplicate reason passes reject and dispose owned textures',async()=>{
  const missing=fixture({reasonCapture:true});missing.api.arm('missing');missing.produce();
  await assert.rejects(missing.api.afterSubmit(),/Missing reason/);assert.ok(missing.readbacks.every(b=>b.destroyed));missing.api.dispose();
  const duplicate=fixture({reasonCapture:true});duplicate.api.arm('duplicate');duplicate.produce();duplicate.resolvePass();
  assert.throws(()=>duplicate.resolvePass(),/Duplicate reason/);await assert.rejects(duplicate.api.afterSubmit(),/Duplicate reason/);
  duplicate.api.dispose();assert.ok(duplicate.nativeTextures.filter(t=>t.desc.label==='aerial-volume-reasons').every(t=>t.destroyed));
});
