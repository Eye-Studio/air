import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectForestGrassView} from '../engine/render/forest-grass-view.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const source=read('rhi/webgpu.js');
const start=source.indexOf('      drawRigidSurfaces(draws,viewport,view){'),end=source.indexOf('      drawRocketPlume(',start);
test('production host draws grass with borrowed MRT/depth BEFORE fog without modifying world packet',()=>{
 const ranges=[{firstIndex:3,indexCount:6}];
 const events=[],matrix=new Float32Array(104),draws=[{mesh:{},frame:matrix,indexRanges:ranges},{mesh:{},frame:matrix}],sceneHit={};
 const frame={fov:60,proCharacterOutput:{viewSlot:1}},viewport={x:0,y:0,width:128,height:128};
 const targets={state:{fxColorView:{},gbufHit0View:{},gbufHit2View:{},characterDepthView:{}},copyMetricDepthForCharacter(){events.push('copy');return sceneHit;}};
 const cover={select(x){events.push('select');assert.deepEqual(x.cameraLocal,[.01,2,0]);return {tiles:[],instances:0};}};
 const context={anchor:[1e15,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],bounds:{min:[-120,-1,-120],max:[120,1,120]},colorMap:{},sampler:{}};
 const env={frame,targets,encoder:{},grassCover:cover,grassContext:context,window:{EngineForestGrass:{select:selectForestGrassView}},
  ensureForestSunMap(){events.push('map');},sunReceiver:()=>null,
  rigidPass:{encode(encoder,mesh,input){assert.equal(input.indexRanges,mesh===draws[0].mesh?ranges:undefined);events.push('rigid');}},grassPass:{encode(encoder,selection,input){events.push('grass');
   assert.equal(frame.rigidComposed,undefined);assert.equal(input.frame,matrix);assert.equal(input.viewSlot,1);
   assert.equal(input.sceneHitView,sceneHit);assert.notEqual(input.sceneHitView,input.hitView);assert.equal(input.colorMap,context.colorMap);}}};
 const api=new Function(...Object.keys(env),'return {'+source.slice(start,end)+'};')(...Object.values(env));
 api.drawRigidSurfaces(draws,viewport,{renderOrigin:{x:1e15,y:0,z:0},camPos:{x:.01,y:2,z:0},camForward:{x:0,y:0,z:1}});
 assert.deepEqual(events,['map','copy','rigid','rigid','select','grass']);assert.equal(frame.rigidComposed,true);
 assert.ok(matrix.every(v=>v===0));
});

test('culled rigid entries do not prevent first visible draw clearing depth',()=>{
 const events=[],frame={proCharacterOutput:{}},visible={mesh:{},frame:new Float32Array(104)};
 const env={frame,encoder:{},grassPass:null,ensureForestSunMap(){events.push('map');},sunReceiver:()=>null,
  targets:{state:{},copyMetricDepthForCharacter(){events.push('copy');return {}; }},
  rigidPass:{encode(encoder,mesh,input){assert.equal(mesh,visible.mesh);assert.equal(input.clearDepth,true);events.push('draw');}}};
 const api=new Function(...Object.keys(env),'return {'+source.slice(start,end)+'};')(...Object.values(env));
 api.drawRigidSurfaces([{mesh:{},indexRanges:[]},visible],{},{});
 assert.deepEqual(events,['map','copy','draw']);
 events.length=0;
 api.drawRigidSurfaces([{mesh:{},indexRanges:[]}],{},{});
 assert.deepEqual(events,[]);
});

test('production preparation publishes only after compilation and cleans cancellation',async()=>{
 const start=source.indexOf('      async prepareForestGrass('),end=source.indexOf('      uploadRigidMesh(',start);
 const events=[],material={colorMap:{},sampler:{}},cover={dispose(){events.push('cover-dispose');}};
 let finish;const pass={prepare:()=>new Promise(r=>{finish=r;}),async dispose(){events.push('pass-dispose');}};
 const env={device:{},staticSunShadows:true,cascadedSunShadows:false,rigidPass:{material:()=>material},mutableRigidResources(){},onStage:(_label,f)=>f(),
  window:{EngineForestGrass:{instances:()=>cover,create:()=>pass}}};
 const api=new Function(...Object.keys(env),`let grassPreparation=null,grassPass=null,grassCover=null,grassContext=null,disposed=false;
  return {${source.slice(start,end)}close(){disposed=true;},state(){return {grassPass,grassCover,grassContext};}};`)(...Object.values(env));
 const preparing=api.prepareForestGrass({patch:{},materialMesh:{},anchor:{x:0,y:0,z:0},axes:[[1,0,0],[0,1,0],[0,0,1]],bounds:{min:[-1,-1,-1],max:[1,1,1]}});
 assert.equal(api.state().grassPass,null);api.close();finish();await assert.rejects(preparing,/closed/);
 assert.deepEqual(events,['cover-dispose','pass-dispose']);assert.equal(api.state().grassPass,null);
});
