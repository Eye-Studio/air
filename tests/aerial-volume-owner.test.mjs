import test from 'node:test';
import assert from 'node:assert/strict';
import {createAerialVolumeOwner as create} from '../rhi/webgpu-aerial-volume.mjs';
globalThis.GPUTextureUsage={STORAGE_BINDING:8};
function fixture(){
  const textures=[],groups=[],events=[];let failView=false,failGroup=false;
  const device={limits:{maxTextureDimension3D:2048},
    createTexture(desc){const t={desc,destroyed:0,createView(d){if(failView)throw Error('view');return {d};},destroy(){this.destroyed++;}};textures.push(t);return t;},
    createBindGroup(desc){if(failGroup)throw Error('group');const g={desc};groups.push(g);return g;}};
  const encoder={beginComputePass({label}){events.push(label);return {setPipeline(){},setBindGroup(){},
    dispatchWorkgroups(...n){events.push(n);},end(){events.push('end');}};}};
  const views=Object.fromEntries(['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','fxColorView','litColorView','fxTempView','fxScratchView'].map(k=>[k,{}]));
  const runtime={producer:{},resolve:{},producerLayout:{},resolveLayout:{},volumeConfig:Object.freeze({tilePixels:16,depthSegments:32,farDistance:1e6,depthScale:1})};
  const owner=create({device,maxBytes:64*1024**2});
  const options={encoder,runtime,views,sceneBindGroup:{},input:'litColor',targetWidth:1026,targetHeight:321,viewWidth:513,viewHeight:321,viewOffsetX:0};
  return {owner,options,device,textures,groups,events,failView:v=>{failView=v;},failGroup:v=>{failGroup=v;}};
}
test('local odd/stereo view dispatches producer then resolve with exact bindings and stable ownership',()=>{
  const f=fixture();f.owner.encode(f.options);
  assert.deepEqual(f.textures[0].desc.size,[66,21,33]);assert.equal(f.textures[0].desc.dimension,'3d');
  assert.deepEqual(f.events,['aerial-volume-produce',[5,3,33],'end','aerial-volume-resolve',[65,41,1],'end']);
  assert.deepEqual(f.groups[0].desc.entries.map(e=>e.binding),[10]);
  assert.deepEqual(f.groups[1].desc.entries.map(e=>e.binding),[0,1,2,3,5,9,10]);
  f.owner.encode({...f.options,viewOffsetX:513});assert.equal(f.textures.length,1);assert.equal(f.groups.length,2);
  f.owner.encode({...f.options,input:'fxTemp'});assert.equal(f.groups.length,3);
  f.owner.encode({...f.options,views:{...f.options.views,litColorView:{}}});assert.equal(f.groups.length,4);
  f.owner.encode({...f.options,runtime:{...f.options.runtime,producerLayout:{}}});assert.equal(f.groups.length,6);
  f.owner.encode({...f.options,viewWidth:256});assert.equal(f.textures.length,2);assert.equal(f.textures[0].destroyed,1);
  f.owner.dispose();f.owner.dispose();assert.equal(f.textures[1].destroyed,1);assert.throws(()=>f.owner.encode(f.options),/disposed/);
});
test('invalid contracts fail before allocation or encoder mutation',()=>{
  const f=fixture();
  for(const patch of [{viewWidth:0},{viewOffsetX:514},{targetHeight:NaN},{input:'unknown'},{views:{}},
    {views:{...f.options.views,litColorView:f.options.views.fxColorView}},
    {runtime:{...f.options.runtime,volumeConfig:{...f.options.runtime.volumeConfig}}},
    {runtime:{...f.options.runtime,volumeConfig:Object.freeze({...f.options.runtime.volumeConfig,depthSegments:3000})}}])
    assert.throws(()=>f.owner.encode({...f.options,...patch}));
  assert.equal(f.textures.length,0);assert.equal(f.events.length,0);
  f.device.limits.maxComputeWorkgroupsPerDimension=32;
  assert.throws(()=>f.owner.encode(f.options),/dispatch/);assert.equal(f.textures.length,0);
  assert.throws(()=>create({device:{limits:{}},maxBytes:1}));assert.throws(()=>create({device:f.device}));
});
test('partial creation failures release only owned texture and allow explicit retry',()=>{
  for(const failure of ['failView','failGroup']){
    const f=fixture();f[failure](true);assert.throws(()=>f.owner.encode(f.options));
    assert.equal(f.textures[0].destroyed,1);assert.equal(f.events.length,0);
    f[failure](false);f.owner.encode(f.options);f.owner.dispose();assert.equal(f.textures[1].destroyed,1);
  }
});
