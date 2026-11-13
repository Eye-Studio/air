import test from 'node:test';
import assert from 'node:assert/strict';
import {createAerialVolumeDemandOwner as create} from '../rhi/webgpu-aerial-volume-demand.mjs';
import {createAerialVolumeLayout} from '../engine/render/aerial-volume-layout.mjs';
globalThis.GPUTextureUsage={STORAGE_BINDING:8};
function fixture(maxBytes=64*1024**2){
  const textures=[],groups=[],events=[];let failure='';
  const device={limits:{maxTextureDimension3D:2048,maxTextureDimension2D:8192},
    createTexture(desc){if(failure==='texture'&&textures.length===1)throw Error('texture failed');
      const t={desc,destroyed:0,createView(){if(failure==='view'&&desc.format==='r32uint')throw Error('view failed');return {};},destroy(){this.destroyed++;}};textures.push(t);return t;},
    createBindGroup(desc){if(failure==='group')throw Error('group failed');groups.push(desc);return {};}};
  const encoder={beginComputePass({label}){events.push(label);return {setPipeline(){},setBindGroup(){},
    dispatchWorkgroups(...args){if(failure==='dispatch')throw Error('dispatch failed');events.push(args);},end(){events.push('end');}};}};
  const config=Object.freeze({tilePixels:16,depthSegments:32,farDistance:1e6,depthScale:1});
  const runtime={volumeConfig:config,...Object.fromEntries(['demand','demandLayout','producer','producerLayout','resolve','resolveLayout'].map(k=>[k,{}]))};
  const views=Object.fromEntries(['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','fxColorView','litColorView','fxTempView'].map(k=>[k,{}]));
  const options={encoder,runtime,views,input:'litColor',sceneBindGroup:{},targetWidth:1026,targetHeight:321,viewWidth:513,viewHeight:321};
  return {device,options,textures,groups,events,owner:create({device,maxBytes}),fail:v=>{failure=v;}};
}
test('three ordered passes use local odd view textures and exact binding sets',()=>{
  const f=fixture();f.owner.encode(f.options);
  assert.deepEqual(f.textures.map(t=>[t.desc.dimension,t.desc.format,t.desc.size]),[
    ['3d','rgba32float',[66,21,33]],['2d','r32uint',[33,21]]]);
  assert.deepEqual(f.groups.map(g=>g.entries.map(e=>e.binding)),[[0,11],[10,11],[0,1,2,3,5,9,10]]);
  assert.deepEqual(f.events,['aerial-volume-demand',[5,3,1],'end','aerial-volume-produce',[5,3,33],'end','aerial-volume-resolve',[65,41,1],'end']);
  f.owner.encode({...f.options,viewOffsetX:513});assert.equal(f.textures.length,2);assert.equal(f.groups.length,3);
  f.owner.encode({...f.options,input:'fxTemp'});assert.equal(f.groups.length,4);
  f.owner.encode({...f.options,views:{...f.options.views,gbufHit0View:{}}});assert.equal(f.groups.length,7);
  f.owner.encode({...f.options,runtime:{...f.options.runtime,demandLayout:{}}});assert.equal(f.groups.length,10);
  f.owner.encode({...f.options,viewWidth:256});assert.equal(f.textures.length,4);assert.ok(f.textures.slice(0,2).every(t=>t.destroyed===1));
  f.owner.dispose();f.owner.dispose();assert.ok(f.textures.every(t=>t.destroyed===1));assert.throws(()=>f.owner.encode(f.options),/disposed/);
});
test('combined budget, both texture limits, rectangles, aliases and runtime validate before allocation',()=>{
  const f=fixture(),c=f.options.runtime.volumeConfig;
  const l=createAerialVolumeLayout({...c,width:513,height:321,maxTextureDimension3D:2048,maxBytes:64*1024**2});
  const limited=create({device:f.device,maxBytes:l.bytes});assert.throws(()=>limited.encode(f.options),/combined/);
  for(const patch of [{viewOffsetX:514},{viewHeight:322},{input:'bad'},{runtime:{...f.options.runtime,demand:null}},
    {views:{...f.options.views,litColorView:f.options.views.fxColorView}}])assert.throws(()=>f.owner.encode({...f.options,...patch}));
  f.device.limits.maxTextureDimension2D=32;assert.throws(()=>f.owner.encode(f.options));
  f.device.limits.maxTextureDimension2D=8192;f.device.limits.maxTextureDimension3D=32;assert.throws(()=>f.owner.encode(f.options));
  f.device.limits.maxTextureDimension3D=2048;f.device.limits.maxComputeWorkgroupsPerDimension=32;assert.throws(()=>f.owner.encode(f.options));
  assert.equal(f.textures.length,0);assert.equal(f.events.length,0);
  assert.throws(()=>create({device:{limits:{maxTextureDimension3D:2048}},maxBytes:1}));
});
test('partial texture/view/group and encoding failures destroy every owned resource',()=>{
  for(const failure of ['texture','view','group','dispatch']){
    const f=fixture();f.fail(failure);assert.throws(()=>f.owner.encode(f.options),/failed/);
    assert.ok(f.textures.every(t=>t.destroyed===1));if(failure==='dispatch')assert.equal(f.events.at(-1),'end');
    else assert.equal(f.events.length,0);
    f.fail('');f.owner.encode(f.options);f.owner.dispose();assert.ok(f.textures.every(t=>t.destroyed===1));
  }
});
