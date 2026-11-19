import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createStaticWorldLayer,FOREST_TILE_SUN_CASTER_HOST_BOUNDARY} from '../engine/render/static-world-layer.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {createLocalFogVolume} from '../engine/world/local-fog-volume.mjs';
import {resolveForestTileLodQa} from '../env/browser/forest-world.mjs';
import {
  FOREST_TILE_LOD_HOST_MAX_RANGES,
  createForestTileGridPlacements,
  createForestTileSharedGeometry,
} from '../engine/render/forest-tile-lod.mjs';

const view=(id='mono',x=0)=>({viewId:id,renderOrigin:{x:1e9,y:0,z:0},camPos:{x,y:0,z:0},camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:0},camForward:{x:0,y:0,z:1}});
const frame={renderWidth:64,renderHeight:32,fov:60,sunDir:{x:0,y:1,z:0},sunIntensity:36,enableSun:true};

function syntheticTileShared(){
  const positions=new Float32Array([
    0,0,0,1,0,0,.5,2,0,
    4,0,0,5,0,0,4.5,2,0,
    0,0,.2,5,0,.2,2.5,.4,.2,
  ]);
  const indices=new Uint32Array([0,1,2,3,4,5,6,7,8]);
  const trees=[
    {east:0,north:0,height:2,radius:.2,indexStart:0,indexCount:3,
      simplified:{firstIndex:0,indexCount:3,errorBoundMeters:.25,errorCertified:true}},
    {east:4,north:0,height:2,radius:.2,indexStart:3,indexCount:3,
      simplified:{firstIndex:3,indexCount:3,errorBoundMeters:.25,errorCertified:true}},
  ];
  return createForestTileSharedGeometry({
    trees,
    mesh:{positions,indices,normals:new Float32Array(positions.length),uvs:new Float32Array(positions.length/3*2)},
    grassRange:{start:6,count:3},
    simplified:{indices:new Uint32Array([0,1,2,3,4,5])},
  });
}
test('static forest transforms subtract F64 anchors before F32 and commit only presented view history',()=>{
  const layer=createStaticWorldLayer({mesh:{},anchor:[1e9+.01,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],makeViewProjection:()=>new Float32Array(16)});
  const a=layer.captureFrame(),first=a.createForView(view(),frame)[0].frame;
  assert.ok(Math.abs(first[28]-.01)<1e-7);assert.equal(first[98],0);a.discard();
  const b=layer.captureFrame();assert.equal(b.createForView(view(),frame)[0].frame[98],0);b.commit();
  const c=layer.captureFrame();assert.equal(c.createForView(view(),frame)[0].frame[98],1);
  assert.equal(c.createForView(view('right',.032),frame)[0].frame[98],0);c.commit();
  assert.throws(()=>c.commit(),/expired/);layer.dispose();assert.throws(()=>layer.captureFrame(),/disposed/);
});

test('forest is registered and uses ordinary actor/free lifecycle without global relief/detail downloads',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8'),menu=readFileSync(new URL('../env/browser/scene-menu.js',import.meta.url),'utf8');
  assert.match(menu,/'forest'/);assert.match(app,/EngineForest.createScene/);assert.match(app,/EngineForest.createWorld/);
  assert.match(app,/sceneMode !== 'forest' && window.EnginePlanetImagery/);
  assert.match(app,/obj.renderable === false/);
  assert.match(readFileSync(new URL('../index.html',import.meta.url),'utf8'),/data-scene-id="forest"/);
});

test('forest mesh and fog preserve the same local camera offset without first adding a global anchor',()=>{
  const layer=createStaticWorldLayer({mesh:{},anchor:[1e15,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],makeViewProjection:()=>new Float32Array(16)});
  const v=view('mono',.01);v.renderOrigin.x=1e15;
  const capture=layer.captureFrame(),words=capture.createForView(v,frame)[0].frame;
  assert.equal(words[28],Math.fround(-.01));
  capture.discard();layer.dispose();
});

test('local fog composes linear HDR after metric depth and preserves metadata alpha without sibling-eye sampling',async()=>{
  Object.assign(globalThis,{GPUShaderStage:{COMPUTE:4},GPUBufferUsage:{UNIFORM:64,COPY_DST:8},GPUTextureUsage:{STORAGE_BINDING:8,COPY_SRC:1}});
  const buffers=[],textures=[],writes=[],copies=[],groups=[];let fence=Promise.resolve();
  const device={queue:{writeBuffer:(b,o,v)=>writes.push({b,v:v.slice()}),onSubmittedWorkDone:()=>fence},
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
    createComputePipelineAsync:async d=>({getBindGroupLayout:()=>d.layout.bindGroupLayouts[0]}),createBindGroup:d=>(groups.push(d),d),
    createBuffer:d=>{const b={...d,dead:0,destroy(){this.dead++;}};buffers.push(b);return b;},
    createTexture:d=>{const t={...d,width:d.size[0],height:d.size[1],dead:0,createView(){return {owner:this};},destroy(){this.dead++;}};textures.push(t);return t;}};
  const pass=await createWebGPULocalFog(device);assert.equal(textures.length,0);
  const texture=format=>({width:64,height:32,format,createView(){return {owner:this};}}),color=texture('rgba16float'),depth=texture('rgba32float');
  const encoder={beginComputePass(){return{setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};},copyTextureToTexture:(...a)=>copies.push(a)};
  pass.beginFrame();const common={encoder,color,depth,frame,volume:createLocalFogVolume({center:[1e9,0,0]}),sourceRadiance:[.1,.13,.15]};
  assert.throws(()=>pass.encode({...common,view:view(),frame:{...frame,fov:NaN},viewport:{x:0,y:0,width:32,height:32}}),/field of view/);
  assert.equal(textures.length,0);assert.equal(buffers.length,0);assert.equal(writes.length,0);
  pass.encode({...common,view:view('left'),viewport:{x:0,y:0,width:32,height:32}});
  pass.encode({...common,view:view('right',.032),viewport:{x:32,y:0,width:32,height:32}});
  assert.notEqual(writes[0].b,writes[1].b);assert.equal(copies.length,2);assert.deepEqual(copies[1][0].origin,[32,0,0]);assert.deepEqual(copies[1][2],[32,32]);
  assert.equal(groups[0].layout.entries[2].texture.sampleType,'unfilterable-float');
  const code=createLocalFogComposeWGSL();assert.match(code,/color\.rgb\*transmission\+frame.source.rgb\*\(1.0-transmission\)\+scatter,color.a/);
  assert.match(code,/frame.rect.xy\+gid.xy/);assert.doesNotMatch(code,/textureSample|displayTransfer|toneMap/);
  assert.throws(()=>pass.beginFrame(),/submitted or discarded/);
  await assert.rejects(pass.dispose(),/Discard local fog encoder/);
  await pass.afterSubmit(encoder);
  fence=Promise.reject(Error('fence failure'));await assert.rejects(pass.dispose(),/fence failure/);assert.ok(buffers.every(b=>b.dead===0)&&textures.every(t=>t.dead===0));
  fence=Promise.resolve();await pass.dispose();assert.ok(buffers.every(b=>b.dead===1)&&textures.every(t=>t.dead===1));
});

test('fog resizing retains unsubmitted scratch and releases it only after submit or discard',async()=>{
  Object.assign(globalThis,{GPUShaderStage:{COMPUTE:4},GPUBufferUsage:{UNIFORM:64,COPY_DST:8},GPUTextureUsage:{STORAGE_BINDING:8,COPY_SRC:1}});
  let finish,fenceCalls=0;const fence=new Promise(resolve=>{finish=resolve;}),textures=[];
  const device={queue:{writeBuffer(){},onSubmittedWorkDone:()=>{fenceCalls++;return fence;}},
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
    createComputePipelineAsync:async d=>({getBindGroupLayout:()=>d.layout.bindGroupLayouts[0]}),createBindGroup:d=>d,
    createBuffer:d=>({...d,destroy(){}}),
    createTexture:d=>{const texture={...d,width:d.size[0],height:d.size[1],dead:0,createView(){return{};},destroy(){this.dead++;}};textures.push(texture);return texture;}};
  const fog=await createWebGPULocalFog(device);
  const encoder=()=>({beginComputePass:()=>({setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}}),copyTextureToTexture(){}});
  const first=encoder(),common={view:view(),frame,volume:createLocalFogVolume(),sourceRadiance:[.1,.1,.1]};
  const encode=(e,size)=>fog.encode({...common,encoder:e,viewport:{x:0,y:0,width:size,height:size},
    color:{width:size,height:size,format:'rgba16float',createView:()=>({})},depth:{width:size,height:size,format:'rgba32float',createView:()=>({})}});
  fog.beginFrame();encode(first,8);encode(first,16);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(fenceCalls,0,'No retirement fence may be requested before submit/discard');
  assert.equal(textures[0].dead,0,'No queue fence can release an unsubmitted texture');
  assert.throws(()=>fog.afterSubmit(encoder()),/mismatch/);
  const submitted=fog.afterSubmit(first);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(fenceCalls,1);assert.equal(textures[0].dead,0);
  finish();await submitted;assert.equal(textures[0].dead,1);assert.equal(textures[1].dead,0);
  fog.beginFrame();const second=encoder();encode(second,32);
  assert.throws(()=>fog.discard(first),/mismatch/);
  fog.discard(second);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(textures[1].dead,1);assert.equal(textures[2].dead,0);
  await fog.dispose();assert.ok(textures.every(t=>t.dead===1));
});

test('loopback forestTiles QA stays off off-host and admits only 1/4/16',()=>{
  assert.equal(resolveForestTileLodQa({hostname:'example.com',search:'?forestTiles=4'}).enabled,false);
  assert.equal(resolveForestTileLodQa({hostname:'localhost',search:''}).enabled,false);
  assert.equal(resolveForestTileLodQa({hostname:'localhost',search:'?forestTiles=9'}).enabled,false);
  const one=resolveForestTileLodQa({hostname:'127.0.0.1',search:'?forestTiles=1'});
  assert.equal(one.enabled,true);
  assert.equal(one.tileCount,1);
  assert.equal(one.includeLodRepresentations,true);
  assert.equal(one.forestTileLod.enabled,true);
  assert.equal(one.forestTileLod.litAcceptance,true);
  assert.equal(one.forestTileLod.maxRanges,FOREST_TILE_LOD_HOST_MAX_RANGES);
  const four=resolveForestTileLodQa({hostname:'localhost',search:'?forestTiles=4'});
  assert.equal(four.tileCount,4);
  assert.equal(four.forestTileLod.litAcceptance,false);
  assert.equal(four.forestTileLod.sunCasterContract.mode,'opt-in-translated-instances');
  assert.match(four.forestTileLod.sunCasterContract.hostBoundary,/prepareStaticSunShadows/);
  assert.match(four.forestTileLod.sunCasterContract.reason,/casterInstances/);
  const sixteen=resolveForestTileLodQa({hostname:'[::1]',search:'?forestTiles=16'});
  assert.equal(sixteen.tileCount,16);
  assert.equal(sixteen.forestLod.enabled,true);
  assert.equal(sixteen.forestTileLod.conservativeViewAdmission,false);
  assert.equal(sixteen.forestTileLod.sunCasterContract.mode,'opt-in-translated-instances');
  const culled=resolveForestTileLodQa({hostname:'localhost',search:'?forestTiles=16&forestTileCull=1'});
  assert.equal(culled.forestTileLod.conservativeViewAdmission,true);
  assert.equal(resolveForestTileLodQa({hostname:'example.com',search:'?forestTiles=16&forestTileCull=1'}).enabled,false);
});

test('opt-in meshTileLod emits per-tile models under one 32-range budget and withholds multi-tile lit',()=>{
  const shared=syntheticTileShared();
  const grid=createForestTileGridPlacements({scale:4,pitchMeters:20});
  const high={},simplified={};
  const layer=createStaticWorldLayer({
    meshes:[high,simplified],
    meshClusters:[null,null],
    anchor:[1e9,0,0],
    axes:[[1,0,0],[0,1,0],[0,0,1]],
    makeViewProjection:()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),
    meshTileLod:{
      enabled:true,
      shared,
      tiles:grid.tiles,
      meshIndex:0,
      simplifiedMeshIndex:1,
      maxPixelError:1,
      maxRanges:FOREST_TILE_LOD_HOST_MAX_RANGES,
      litAcceptance:false,
    },
  });
  const status=layer.forestTileLodStatus();
  assert.equal(status.litAcceptance,false);
  assert.equal(status.sunCasterContract.hostBoundary,FOREST_TILE_SUN_CASTER_HOST_BOUNDARY);
  assert.equal(status.sunCasterContract.litAcceptance,false);
  const capture=layer.captureFrame();
  const draws=capture.createForView(view(),frame);
  const tileDraws=draws.filter(d=>d.forestTile===true);
  assert.ok(tileDraws.length>=4);
  assert.ok(tileDraws.every(d=>Array.isArray(d.indexRanges)&&d.indexRanges.length>0));
  const translations=new Set(tileDraws.map(d=>`${d.frame[28]}|${d.frame[29]}|${d.frame[30]}`));
  assert.ok(translations.size>=2,'Distinct tile transforms required; no silent single-anchor reuse');
  const coverage=layer.forestTileLodStatus().lastCoverage;
  assert.equal(coverage.ok,true);
  assert.equal(coverage.plannedTiles,4);
  assert.equal(coverage.coveredTrees,shared.treeCount*4);
  assert.ok(coverage.totalRuns<=FOREST_TILE_LOD_HOST_MAX_RANGES);
  assert.equal(layer.forestTileSubmittedCoverage(),null);
  capture.commit();
  assert.deepEqual(layer.forestTileSubmittedCoverage(),[coverage]);
  const discarded=layer.captureFrame();
  discarded.createForView({...view(),viewId:'discarded'},frame);
  discarded.discard();
  assert.deepEqual(layer.forestTileSubmittedCoverage(),[coverage]);
  assert.equal(coverage.litAcceptance,false);
  assert.equal(coverage.gpuAcceptance,false);
  capture.discard();
  layer.dispose();
});

test('canonical static layer without meshTileLod keeps single-model draws',()=>{
  const layer=createStaticWorldLayer({
    mesh:{},
    anchor:[1e9,0,0],
    axes:[[1,0,0],[0,1,0],[0,0,1]],
    makeViewProjection:()=>new Float32Array(16),
  });
  assert.equal(layer.forestTileLodStatus(),null);
  const capture=layer.captureFrame();
  const draws=capture.createForView(view(),frame);
  assert.equal(draws.length,1);
  assert.equal(draws[0].forestTile,undefined);
  capture.discard();
  layer.dispose();
});

test('single-tile QA may accept lit only when host single-anchor matches that tile',()=>{
  const shared=syntheticTileShared();
  const grid=createForestTileGridPlacements({scale:1,pitchMeters:20});
  const layer=createStaticWorldLayer({
    meshes:[{}],
    meshClusters:[null],
    anchor:[0,0,0],
    axes:[[1,0,0],[0,1,0],[0,0,1]],
    makeViewProjection:()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),
    meshTileLod:{
      enabled:true,shared,tiles:grid.tiles,meshIndex:0,maxPixelError:1,litAcceptance:true,
    },
  });
  assert.equal(layer.forestTileLodStatus().litAcceptance,true);
  assert.equal(layer.forestTileLodStatus().sunCasterContract.mode,'single-anchor-matches-one-tile');
  layer.dispose();
});

test('forest-world opt-in multi-tile Sun casters pass translated offsets; single tile stays no-instance',()=>{
  const source=readFileSync(new URL('../env/browser/forest-world.mjs',import.meta.url),'utf8');
  assert.match(source,/casterInstances/);
  assert.match(source,/forestTileCasterLocalOffsets/);
  assert.match(source,/unionForestTileTreeBounds/);
  assert.match(source,/tileCount>1/);
  assert.match(source,/meshIndex:1/);
  assert.match(source,/offsets\[i\*3\+2\]=-north/);
  assert.match(source,/never camera LOD ranges/);
  assert.match(source,/forestLodShadowMeshes\(\[ground,mesh\]\)/);
  const host=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  assert.match(host,/casterInstances/);
  assert.match(host,/instanceBuffer/);
  assert.match(host,/instanceCount/);
  assert.match(host,/staticSunInstanceBuffer\?\.destroy/);
});
