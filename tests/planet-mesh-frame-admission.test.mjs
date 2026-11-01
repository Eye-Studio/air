import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createPlanetMeshFrameAdmission as create} from '../rhi/planet-mesh-frame-admission.mjs';
const view=()=>({camPos:{x:0,y:0,z:1},bodyCenter:{x:0,y:0,z:0}});
const blocked=error=>error.code==='AIR_PLANET_MESH_NOT_ADMITTED';
function setup(){
 let generation=1;const writes=[];
 const source={terrainBuffer:{},getPlanetMeshSceneGeneration:()=>generation,
  writePlanetMeshView(slot,camera,body){writes.push({slot,camera,body});return 64+slot*64;}};
 const owner=create(source);return{source,owner,writes,setGeneration:value=>generation=value};
}
test('missing geometry defers every view, cannot begin or fabricate interpolation history',()=>{
 const g=setup();g.setGeneration(null);assert.equal(g.owner.prepare([view()]),false);assert.equal(g.writes.length,0);
 assert.throws(()=>g.owner.begin(1,false),blocked);
 g.setGeneration(1);assert.equal(g.owner.prepare([],{skipSceneRender:true}),false);
});
test('all stereo/compare headers are prepared before begin and then reused without another write',()=>{
 const g=setup(),views=[view(),view(),view()];
 assert.equal(g.owner.prepare(views),true);assert.equal(g.writes.length,3);assert.equal(g.owner.begin(3,false),true);
 for(let slot=0;slot<3;slot++)assert.equal(g.owner.header(slot,views[slot]),64+slot*64);
 assert.equal(g.writes.length,3);g.owner.validate();g.owner.finish({rendered:true});
 assert.equal(g.owner.prepare([],{skipSceneRender:true}),true);assert.equal(g.owner.begin(0,true),false);g.owner.finish();
});
test('a missing later eye or concurrent generation change rejects the entire plan',()=>{
 const g=setup(),base=g.source.writePlanetMeshView;
 g.source.writePlanetMeshView=(slot,...args)=>slot===1?0:base(slot,...args);
 assert.equal(g.owner.prepare([view(),view()]),false);assert.throws(()=>g.owner.begin(2,false),blocked);
 g.source.writePlanetMeshView=(...args)=>{const header=base(...args);g.setGeneration(2);return header;};
 assert.equal(g.owner.prepare([view()]),false);assert.throws(()=>g.owner.begin(1,false),blocked);
});
test('buffer replacement, stale plan, wrong view identity and mid-encoding invalidation fail closed',()=>{
 const g=setup(),v=view();g.owner.prepare([v]);g.source.terrainBuffer={};assert.throws(()=>g.owner.begin(1,false),blocked);
 g.owner.prepare([v]);g.owner.begin(1,false);assert.throws(()=>g.owner.prepare([v]),/idle/);
 assert.throws(()=>g.owner.header(0,view()),blocked);g.setGeneration(null);assert.throws(()=>g.owner.validate(),blocked);
 assert.throws(()=>g.owner.finish({rendered:true}),blocked);
});
test('waiting invalidates interpolation until a real frame is rendered and resets its history',()=>{
 const g=setup(),v=view();g.owner.prepare([v]);g.owner.begin(1,false);g.owner.finish({rendered:true});
 g.setGeneration(null);assert.equal(g.owner.prepare([v]),false);g.setGeneration(2);
 assert.equal(g.owner.prepare([],{skipSceneRender:true}),false);
 assert.equal(g.owner.prepare([v]),true);assert.equal(g.owner.begin(1,false),true);g.owner.finish({rendered:true});
});
test('invalid ports, view counts and coordinates reject before any GPU-header writes',()=>{
 assert.throws(()=>create(),/ports/);const g=setup();
 for(const views of [null,[view(),view(),view(),view()],[view(),{camPos:{x:NaN,y:0,z:0}}]])assert.throws(()=>g.owner.prepare(views));
 assert.equal(g.writes.length,0);assert.equal(g.owner.prepare([view()]),true);assert.throws(()=>g.owner.begin(2,false),blocked);
});

test('unaligned or aliased headers cannot admit an exclusive stereo frame',()=>{
 const g=setup();g.source.writePlanetMeshView=()=>65;assert.equal(g.owner.prepare([view()]),false);
 g.source.writePlanetMeshView=()=>64;assert.equal(g.owner.prepare([view(),view()]),false);
});

test('discarded refit encoder aborts admission and permits a reset full CPU recovery frame',()=>{
 const g=setup(),v=view();g.owner.prepare([v]);g.owner.begin(1,false);
 g.owner.abort();assert.equal(g.owner.status().state,'waiting');
 assert.equal(g.owner.prepare([],{skipSceneRender:true}),false);
 assert.equal(g.owner.prepare([v]),true);assert.equal(g.owner.begin(1,false),true);
 g.owner.header(0,v);g.owner.finish({rendered:true});assert.equal(g.owner.status().rendered,true);
});

test('actual RHI refit failure resets active exclusive admission when discarding its encoder',()=>{
 const g=setup(),v=view();g.owner.prepare([v]);g.owner.begin(1,false);
 const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 const begin=source.indexOf('      setScene(scene) {'),end=source.indexOf('      canStageCharacterFrame()',begin);assert.ok(begin>=0&&end>begin);
 const context={disposed:false,encoder:{},frame:{},lineLighting:true,refitEnabled:true,refitFailure:null,refitPending:false,refitPublication:null,refitStatusMonitor:null,
  refitPass:{encode(){throw Error('injected refit failure');},abort(){}},sceneBuffers:{getCharacterShadowRefitOutput:()=>({})},
  gpuTimer:null,characterPass:null,abortTransmissionSample(){},planetFrameAdmission:g.owner};
 vm.runInNewContext('this.api=({'+source.slice(begin,end)+'});',context);
 assert.throws(()=>context.api.setScene({characterShadowGpu:{}}),e=>e.code==='AIR_CHARACTER_REFIT_RETRY_CPU');
 assert.equal(context.encoder,null);assert.equal(context.frame,null);assert.equal(g.owner.status().state,'waiting');
 assert.equal(g.owner.prepare([v]),true);assert.equal(g.owner.begin(1,false),true);g.owner.finish({rendered:true});
});
