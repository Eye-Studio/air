import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {packForestCharacterLighting as pack,createForestCharacterShader as shader} from '../engine/render/forest-character-lighting.mjs';
import {createLocalFogVolume,localFogOpticalDepth} from '../engine/world/local-fog-volume.mjs';
import {createStaticSunShadowFrame} from '../engine/render/static-sun-shadow-frame.mjs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const axes=[[1,0,0],[0,1,0],[0,0,1]],zero={x:0,y:0,z:0};
const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const shadow={matrix:identity,enabled:true},sunDir={x:1,y:0,z:0};
const transform=(packet,base,p,w=1)=>[0,1,2].map(row=>p.reduce((s,v,col)=>s+packet[base+col*4+row]*v,packet[base+12+row]*w));
function surface(){
 const ctx={window:{}};
 for(const path of ['shaders/webgpu/ray-header.js','shaders/webgpu/character.js'])vm.runInNewContext(read(path),ctx);
 return ctx.window.EngineCharacterShaders.surface;
}
test('optional shader changes only direct Sun; real world-position and mapped normal/view code remain',()=>{
 const original=surface(),variant=shader(original);
 assert.match(variant,/forestCharacterDirect\(input.worldPos\)/);
 assert.match(variant,/@group\(1\) @binding\(0\)/);
 assert.match(variant,/localFogOpticalDepth\(o,d,1.0e9/);
 assert.ok(variant.endsWith(original.replace('let sunScale = u.sunDir.w * u.lighting.x * 0.06;',
  'let sunScale = u.sunDir.w * u.lighting.x * 0.06 * forestCharacterDirect(input.worldPos);')));
 for(const code of ['let viewDir = normalize(-input.worldPos);','let nGeom = normalize(input.normal);','dpdx(input.worldPos)'])assert.ok(variant.includes(code));
 assert.doesNotMatch(original,/forestCharacter|@group\(1\)/);
 assert.throws(()=>shader('drift'),/Unreviewed/);
});

test('actual character owner snapshots per-view packets, validates disabled depth binding and disposes',async()=>{
 const writes=[],buffers=[],textures=[],groups=[],pipelines=[],renders=[];
 const device={createSampler:()=>({}),createBindGroupLayout:x=>x,createPipelineLayout:x=>x,
  createBindGroup(x){groups.push(x);return x;},
  createBuffer(x){const b={...x,dead:false,destroy(){this.dead=true;}};buffers.push(b);return b;},
  createTexture(x){const t={...x,dead:false,createView(){return {texture:t};},destroy(){this.dead=true;}};textures.push(t);return t;},
  createShaderModule:x=>({...x,getCompilationInfo:async()=>({messages:[]})}),
  async createRenderPipelineAsync(x){pipelines.push(x);return x;},
  queue:{writeBuffer(buffer,offset,data){writes.push({buffer,data:new Float32Array(data)});}}};
 const ctx={window:{EngineCharacterShaders:{surface:surface(),shadow:''},EngineForestCharacterLighting:{shader}},Float32Array,Uint32Array,
  GPUShaderStage:{VERTEX:1,FRAGMENT:2},GPUBufferUsage:{VERTEX:1,INDEX:2,COPY_DST:4,UNIFORM:8},
  GPUTextureUsage:{TEXTURE_BINDING:1,RENDER_ATTACHMENT:2}};
 vm.runInNewContext(read('rhi/character-pass.js'),ctx);
 const owner=await ctx.window.EngineCharacterPass.createWebGPUPass(device,'rgba16float',{proOnly:true});
 owner.setTextureViews({color:{},normal:{},metallic:{},roughness:{}});
 await owner.uploadMesh({vertexCount:3,indexCount:3,indices:new Uint16Array([0,1,2])});
 assert.equal(owner.forestLightingReady(),false);
 const first=owner.prepareForestLighting(),second=owner.prepareForestLighting();
 assert.equal(first,second,'parallel preparation shares the exact in-flight promise');
 await first;assert.equal(owner.forestLightingReady(),true);
 assert.equal(pipelines.length,2);assert.equal(textures.filter(t=>t.format==='depth32float').length,1);
 const encoder={beginRenderPass(){const r={groups:[]};renders.push(r);return {
  setPipeline(x){r.pipeline=x;},setBindGroup(i,g){r.groups[i]=g;},setViewport(){},setScissorRect(){},
  setVertexBuffer(){},setIndexBuffer(){},drawIndexed(){},end(){}};}};
 const state={viewProjMatrix:identity,modelMatrix:identity,positions:new Float32Array(9),normals:new Float32Array(9),uvs:new Float32Array(6)};
 const targets={characterDepthView:{},fxColorView:{},gbufHit0View:{},gbufHit2View:{}};
 const draw=lighting=>owner.draw(encoder,{}, {},state,{x:0,y:0,width:2,height:2},
  {sunDir,sunIntensity:0,rawDirectSun:12,materialDebug:'normal-view'},null,targets,targets.characterDepthView,null,lighting);
 owner.beginFrame();
 const packet=pack({view:{renderOrigin:zero,camPos:zero},fog:false});
 draw({packet});packet[57]=1;draw({packet});
 const uploads=writes.filter(w=>w.buffer.size===240);
 assert.equal(uploads.length,2);assert.notEqual(uploads[0].buffer,uploads[1].buffer);
 assert.equal(uploads[0].data[57],0);assert.equal(uploads[1].data[57],1);
 for(const render of renders){
  const group=render.groups[1];assert.equal(group.layout.entries[0].buffer.minBindingSize,240);
  assert.equal(group.layout.entries[1].texture.sampleType,'depth');
  assert.equal(group.entries[1].resource.texture.format,'depth32float');
 }
 const uniforms=writes.filter(w=>w.buffer.size===512);assert.equal(uniforms[0].data[35],12);
 assert.equal(uniforms[0].data[39],3,'normal-view diagnostic ABI unchanged');
 draw(null);assert.equal(writes.filter(w=>w.buffer.size===512).at(-1).data[35],0);
 assert.equal(renders.at(-1).groups[1],undefined);
 const dummy=textures.find(t=>t.format==='depth32float');
 owner.dispose();assert.equal(dummy.dead,true);assert.ok(uploads.every(w=>w.buffer.dead));
 await assert.rejects(owner.prepareForestLighting(),/closed/);
 const legacy=await ctx.window.EngineCharacterPass.createWebGPUPass(device,'rgba16float');
 legacy.setTextureViews({color:{},normal:{},metallic:{},roughness:{}});
 await legacy.uploadMesh({vertexCount:3,indexCount:3,indices:new Uint16Array([0,1,2])});
 const compile=device.createRenderPipelineAsync;
 device.createRenderPipelineAsync=async()=>{throw Error('injected receiver pipeline failure');};
 const textureCount=textures.length;
 await assert.rejects(legacy.prepareForestLighting(),/injected/);
 assert.equal(textures.length,textureCount,'failed preparation never allocates dummy');
 assert.equal(legacy.forestLightingReady(),false);
 device.createRenderPipelineAsync=compile;
 await legacy.prepareForestLighting();
 legacy.beginFrame();
 legacy.draw(encoder,{}, {},state,{x:0,y:0,width:2,height:2},{sunDir,sunIntensity:0,rawDirectSun:12},null,null,{},null,{packet});
 assert.equal(renders.at(-1).pipeline.fragment.entryPoint,'fsMain');
 assert.equal(renders.at(-1).pipeline.fragment.module.label,'forest-character');
 legacy.dispose();
 const closing=await ctx.window.EngineCharacterPass.createWebGPUPass(device,'rgba16float',{proOnly:true});
 let resume;
 device.createRenderPipelineAsync=()=>new Promise(resolve=>{resume=resolve;});
 const closingPreparation=closing.prepareForestLighting(),countBeforeClose=textures.length;
 closing.dispose();resume({});
 await assert.rejects(closingPreparation,/closed during preparation/);
 assert.equal(textures.length,countBeforeClose,'dispose while compiling cannot leak late dummy');
 assert.equal(closing.forestLightingReady(),false);
});

test('malformed fog packets reject before publishing GPU data',()=>{
 const valid={view:{renderOrigin:zero,camPos:zero},volume:createLocalFogVolume(),sunDir,fog:true};
 for(const mutate of [
  x=>{x.fog=1;},x=>{x.shadows='true';},x=>{x.view={};},x=>{x.sunDir=zero;},
  x=>{x.sunDir={x:NaN,y:0,z:0};},x=>{x.volume=null;},x=>{x.volume={...x.volume,coreRadius:1};},
  x=>{x.volume={...x.volume,extinction:-1};},x=>{x.volume={...x.volume,radii:[1,0,1]};},
  x=>{x.volume={...x.volume,center:[0,NaN,0]};},x=>{x.volume={...x.volume,axes:[[2,0,0],[0,1,0],[0,0,1]]};},
 ]){const input={...valid};mutate(input);assert.throws(()=>pack(input),/forest|Forest|fog/);}
});
test('packet preserves F64 subtraction and small offsets before F32; fragment positions differ',()=>{
 const huge=2**50,volume=createLocalFogVolume({center:[huge,0,0],radii:[2,4,8]});
 const packet=pack({shadow,anchor:[huge,0,0],axes,view:{renderOrigin:{x:huge+.25,y:0,z:0},camPos:{x:.0625,y:0,z:0}},
  volume,sunDir,shadows:true,fog:true});
 assert.equal(packet.byteLength,240);assert.equal(packet[28],.3125);assert.equal(packet[48],.15625);
 assert.deepEqual(transform(packet,16,[1,0,0]),[1.3125,0,0]);
 assert.deepEqual(transform(packet,16,[-1,0,0]),[-.6875,0,0]);
 assert.equal(packet[32],1);assert.equal(packet[57],1);
 // Camera orientation must NOT rotate world-axis positions/directions a second time.
 const rotated=pack({shadow,anchor:[huge,0,0],axes,view:{renderOrigin:{x:huge+.25,y:0,z:0},camPos:{x:.0625,y:0,z:0},
  camRight:{x:0,y:0,z:1},camForward:{x:-1,y:0,z:0}},volume,sunDir,shadows:true,fog:true});
 assert.deepEqual(rotated,packet);
});
test('direct fog matches analytic field inside/outside/zero, independently of geometry shadows',()=>{
 const volume=createLocalFogVolume({radii:[2,4,8]}),normalized=createLocalFogVolume({radii:[1,1,1],coreRadius:volume.coreRadius});
 for(const position of [[0,0,0],[-5,0,0],[5,0,0],[0,10,0]])for(const extinction of [0,volume.extinction]){
  const v={...volume,extinction};
  const packet=pack({axes,anchor:[0,0,0],view:{renderOrigin:zero,camPos:zero},volume:v,sunDir,shadows:false,fog:true});
  const o=transform(packet,36,position),d=transform(packet,36,[1,0,0],0),length=Math.hypot(...d);
  const tau=localFogOpticalDepth({...normalized,extinction},o,d.map(x=>x/length),1e9)*1/length;
  assert.ok(Math.abs(tau-localFogOpticalDepth(v,position,[1,0,0],1e9))<1e-7);
  assert.equal(packet[32],0);assert.equal(packet[57],1);
 }
 const off=pack({view:{renderOrigin:zero,camPos:zero},fog:false});
 assert.equal(off[32],0);assert.equal(off[57],0);
});

test('production host lazily builds map BEFORE actor, Compare off/on once, no inner frame capture',()=>{
 const source=read('rhi/webgpu.js');
 const demand=source.slice(source.indexOf('    function ensureForestSunMap('),source.indexOf('    function sunReceiver('));
 const draw=source.slice(source.indexOf('      drawCharacter(drawState,'),source.indexOf('      endFrame()'));
 const events=[],packets=[],frame={enableSun:0,enableShadows:1,enableAtmosphere:1,proCharacterOutput:{},rasterRigidPending:true};
 const caster={anchor:[0,0,0],axes,bounds:{min:[-5,0,-5],max:[5,10,5]},geometry:[{}],volume:createLocalFogVolume()};
 const pass={forestLightingReady:()=>true,draw(...args){events.push('actor');packets.push(args.at(-1));}};
 const env={frame,cascadedSunShadows:false,characterPass:pass,staticSunCaster:caster,staticSunPass:{encode(encoder,{frame}){events.push('map');return {...frame,view:{}};}},
  encoder:{},dofMotionCut:false,targets:{state:{},copySceneForCharacter(){}},
  window:{EngineStaticSunShadow:{frame:createStaticSunShadowFrame},EngineForestCharacterLighting:{pack}}};
 const host=new Function(...Object.keys(env),`let staticSunSnapshot=null;${demand}return {${draw}};`)(...Object.values(env));
 const view={renderOrigin:zero,camPos:zero};
 const run=()=>host.drawCharacter({}, {}, {sunDir,rawDirectSun:10},null,null,view);
 run();assert.deepEqual(events,['actor']);assert.equal(packets[0].packet[32],0);
 Object.assign(frame,{enableSun:1,sunDir:{x:0,y:1,z:0}});run();run();
 assert.deepEqual(events,['actor','map','actor','actor']);assert.equal(packets[1].packet[32],1);
 frame.enableShadows=0;run();assert.equal(packets.at(-1).packet[32],0);assert.equal(packets.at(-1).packet[57],1);
 frame.skipSceneRender=true;run();assert.equal(events.length,5);
 assert.doesNotMatch(demand,/\bframe\.|\bencoder\b/);
 const app=read('env/browser/app.js'),raw=app.match(/rawDirectSun:([^\n]+)/)[1];
 assert.doesNotMatch(raw,/sunShadow|sunVisibleAtCharacter|sunVisibilityFromSceneJS/);
 assert.match(app,/sunIntensity: sunLit/); // fallback retained
});
