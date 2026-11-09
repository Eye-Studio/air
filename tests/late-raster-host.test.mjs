import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const start=source.indexOf('      async prepareLocalFog(){'),end=source.indexOf('      drawLocalFog(',start);
const drawEnd=source.indexOf('      async prepareStaticSunShadows(',end);
assert.ok(start>0&&end>start&&drawEnd>end);
function preparation({enabled=true,fail=false}={}){
 const events=[],fog={dispose:async()=>events.push('fog:dispose')},atmosphere={dispose:()=>events.push('atmosphere:dispose')};
 const context={staticSunShadows:enabled,cascadedSunShadows:false,localFogPreparation:null,localFogPass:null,disposed:false,maxSpheres:32,device:{},
  mutableRigidResources:()=>events.push('mutable'),onStage:async(label,work)=>{events.push(label);return work();},
  window:{EngineLocalFog:{create:async()=>{events.push('fog:create');return fog;}},EngineLateRasterAtmosphere:{create:async()=>{events.push('atmosphere:create');if(fail)throw Error('compile failed');return atmosphere;}}}};
 const rhi=vm.runInNewContext('({'+source.slice(start,end)+'})',context);return{context,rhi,events};
}
test('actual forest preparation owns both passes and reuses one pending job',async()=>{
 const {context,rhi,events}=preparation();await rhi.prepareLocalFog();await rhi.prepareLocalFog();
 assert.equal(events.filter(e=>e==='fog:create').length,1);assert.equal(events.filter(e=>e==='atmosphere:create').length,1);
 await context.localFogPass.dispose();assert.deepEqual(events.slice(-2),['fog:dispose','atmosphere:dispose']);
});
test('non-forest preparation never creates a late atmosphere pass; compile failure cleans fog',async()=>{
 const ordinary=preparation({enabled:false});await ordinary.rhi.prepareLocalFog();assert.ok(!ordinary.events.includes('atmosphere:create'));
 const broken=preparation({fail:true});await assert.rejects(broken.rhi.prepareLocalFog(),/compile failed/);
 assert.equal(broken.context.localFogPass,null);assert.equal(broken.events.filter(e=>e==='fog:dispose').length,1);
});
test('closed RHI rejects prepared passes and disposes both instead of publishing them',async()=>{
 const fixture=preparation();fixture.context.disposed=true;
 await assert.rejects(fixture.rhi.prepareLocalFog(),/closed during preparation/);
 assert.equal(fixture.context.localFogPass,null);assert.deepEqual(fixture.events.slice(-2),['fog:dispose','atmosphere:dispose']);
});
test('actual forest view snapshots HDR and applies atmosphere before local fog, respecting the view slot',()=>{
 const events=[],record={viewSlot:1,viewWidth:61,viewHeight:7},viewport={x:64,y:0,width:61,height:7};
 const groups=[{id:0},{id:1}],targetGroup={},encoder={},receiver={};
 const context={encoder,frame:{proCharacterOutput:record,rigidComposed:true,enableAtmosphere:1},proSceneBindGroups:groups,proBufferBindGroups:{atmosphere:targetGroup},
  targets:{copyLateRasterAtmosphereInput(e,v){assert.equal(e,encoder);assert.equal(v,viewport);events.push('copy');},getLocalFogTextures(){return{color:{},depth:{}};}},
  sunReceiver:()=>receiver,
  localFogPass:{atmosphere:{encode(e,a){assert.equal(e,encoder);assert.equal(a.sceneGroup,groups[1]);assert.equal(a.targetGroup,targetGroup);assert.equal(a.width,61);assert.equal(a.height,7);events.push('atmosphere');}},
   encode(a){assert.equal(a.encoder,encoder);assert.equal(a.sunShadow,receiver);assert.deepEqual(Array.from(a.sourceRadiance),[0,0,0]);events.push('fog');}}};
 const rhi=vm.runInNewContext('({'+source.slice(end,drawEnd)+'})',context);
 rhi.drawLocalFog({}, {}, viewport);assert.deepEqual(events,['copy','atmosphere','fog']);
 context.frame.enableAtmosphere=0;events.length=0;rhi.drawLocalFog({}, {}, viewport);assert.deepEqual(events,['fog']);
 context.frame.skipSceneRender=true;assert.throws(()=>rhi.drawLocalFog({}, {}, viewport),/unfinished/);
});
