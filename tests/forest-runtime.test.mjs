import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createStaticWorldLayer} from '../engine/render/static-world-layer.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {createLocalFogVolume} from '../engine/world/local-fog-volume.mjs';

const view=(id='mono',x=0)=>({viewId:id,renderOrigin:{x:1e9,y:0,z:0},camPos:{x,y:0,z:0},camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:0},camForward:{x:0,y:0,z:1}});
const frame={renderWidth:64,renderHeight:32,fov:60,sunDir:{x:0,y:1,z:0},sunIntensity:36,enableSun:true};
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
  pass.encode({...common,view:view('left'),viewport:{x:0,y:0,width:32,height:32}});
  pass.encode({...common,view:view('right',.032),viewport:{x:32,y:0,width:32,height:32}});
  assert.notEqual(writes[0].b,writes[1].b);assert.equal(copies.length,2);assert.deepEqual(copies[1][0].origin,[32,0,0]);assert.deepEqual(copies[1][2],[32,32]);
  assert.equal(groups[0].layout.entries[2].texture.sampleType,'unfilterable-float');
  const code=createLocalFogComposeWGSL();assert.match(code,/color\.rgb\*transmission\+frame.source.rgb\*\(1.0-transmission\),color.a/);
  assert.match(code,/frame.rect.xy\+gid.xy/);assert.doesNotMatch(code,/textureSample|displayTransfer|toneMap/);
  fence=Promise.reject(Error('fence failure'));await assert.rejects(pass.dispose(),/fence failure/);assert.ok(buffers.every(b=>b.dead===0)&&textures.every(t=>t.dead===0));
  fence=Promise.resolve();await pass.dispose();assert.ok(buffers.every(b=>b.dead===1)&&textures.every(t=>t.dead===1));
});
