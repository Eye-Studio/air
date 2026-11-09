import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { packForestCharacterLighting as pack, createForestCharacterShader as shader } from '../engine/render/forest-character-lighting.mjs';
import { packCascadedSunShadowReceiver } from '../engine/render/cascaded-sun-shadow-receiver.mjs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { createFocusedSunShadowFrame } from '../engine/render/focused-sun-shadow-frame.mjs';
import { createLocalFogVolume } from '../engine/world/local-fog-volume.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const axes=[[1,0,0],[0,1,0],[0,0,1]],zero={x:0,y:0,z:0};
const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const options={bounds:{min:[-160,-1,-160],max:[160,40,160]},axes,worldSun:[.3,1,.2]};
const shadow=createStaticSunShadowFrame(options),nearShadow=createFocusedSunShadowFrame({...options,
  receiverBounds:{min:[-24,-1,-24],max:[24,7,24]}});
const volume=createLocalFogVolume({center:[1e15,0,0],radii:[6,6,6]});
const input={shadow,nearShadow,anchor:[1e15,0,0],axes,view:{renderOrigin:[1e15,0,0],camPos:[.01,2,.01]},
  volume,sunDir:[.3,1,.2],shadows:true,fog:true};
function surface(){const ctx={window:{}};for(const path of ['shaders/webgpu/ray-header.js','shaders/webgpu/character.js'])vm.runInNewContext(read(path),ctx);return ctx.window.EngineCharacterShaders.surface;}

test('320B character packet preserves exact old240B prefix and appends 56-word cascade tail',()=>{
  for(const shadows of [false,true])for(const fog of [false,true]){
    const args={...input,shadows,fog},old=pack(args),packet=pack({...args,cascadedSunShadows:true});
    const cascade=packCascadedSunShadowReceiver({shadow,nearShadow,anchor:input.anchor,axes,
      inputOrigin:input.view.renderOrigin,inputOffset:input.view.camPos,enabled:shadows});
    assert.equal(old.byteLength,240);assert.equal(packet.byteLength,320);
    assert.deepEqual(new Uint8Array(packet.buffer,0,240),new Uint8Array(old.buffer));
    assert.deepEqual(packet.slice(60),cascade.slice(36));
    assert.deepEqual(packet.slice(60,76),nearShadow.matrix);assert.equal(packet[76],Number(shadows));
    assert.equal(packet[28],Math.fround(.01));assert.equal(packet[48],fog?Math.fround(.01/6):0);
  }
});

test('far/near off, null near and fog gates remain independent and inputs reject without ABI coercion',()=>{
  const base=pack({...input,cascadedSunShadows:true}),noShadow=pack({...input,cascadedSunShadows:true,shadows:false});
  assert.equal(noShadow[32],0);assert.equal(noShadow[76],0);assert.equal(noShadow[57],1);
  assert.deepEqual(base.slice(36,60),noShadow.slice(36,60));
  const noFog=pack({...input,cascadedSunShadows:true,fog:false});
  assert.equal(noFog[32],1);assert.equal(noFog[76],1);assert.equal(noFog[57],0);
  assert.deepEqual(noFog.slice(60),base.slice(60));
  for(const near of [null,{...nearShadow,enabled:false}]){
    const packet=pack({...input,nearShadow:near,cascadedSunShadows:true});
    assert.equal(packet[32],1);assert.equal(packet[76],0);assert.equal(packet[57],1);
    if(near===null)assert.deepEqual(packet.slice(60,76),identity);
  }
  const horizon=pack({...input,shadow:{...shadow,enabled:false},cascadedSunShadows:true});
  assert.equal(horizon[32],0);assert.equal(horizon[76],0);assert.equal(horizon[57],1);
  const absent=pack({view:{renderOrigin:zero,camPos:zero},cascadedSunShadows:true});
  assert.equal(absent.length,80);assert.equal(absent[32],0);assert.equal(absent[76],0);
  for(const patch of [{cascadedSunShadows:1},{shadows:1},{fog:1},{nearShadow:{...nearShadow,matrix:new Float32Array(15)}}])
    assert.throws(()=>pack({...input,cascadedSunShadows:true,...patch}));
});

test('old default forest WGSL is byte-identical; optional variant only extends direct-beam receiver',()=>{
  const original=surface(),old=shader(original),cascade=shader(original,{cascadedSunShadows:true});
  assert.equal(old,shader(original,{cascadedSunShadows:false}));
  assert.equal(createHash('sha256').update(old).digest('hex'),'e1ba8d365662c69db876eb6d9b74929e9e1201f9065f3ba5e4aa1fd9d3719ea6');
  assert.doesNotMatch(old,/nearMatrix|forestCharacterNearMap|cascadedSunShadowVisibility/);
  assert.match(cascade,/medium:vec4f, nearMatrix:mat4x4f, nearParams:vec4f/);
  assert.match(cascade,/@group\(1\) @binding\(2\) var forestCharacterNearMap:texture_depth_2d/);
  assert.match(cascade,/cascadedSunShadowVisibility\(forestCharacterMap,forestCharacterNearMap/);
  assert.match(cascade,/nearParams.x>0.5,forestCharacter.nearParams.z,forestCharacter.nearParams.w/);
  assert.match(cascade,/if\(forestCharacter.shadowParams.x>0.5\)/);
  assert.match(cascade,/if\(forestCharacter.medium.y>0.5\)/);
  assert.equal((cascade.match(/fn staticSunShadowVisibility/g)||[]).length,1);
  const changed=original.replace('let sunScale = u.sunDir.w * u.lighting.x * 0.06;',
    'let sunScale = u.sunDir.w * u.lighting.x * 0.06 * forestCharacterDirect(input.worldPos);');
  assert.ok(cascade.endsWith(changed),'all existing surface/ambient/local-light math stays byte-identical');
  assert.throws(()=>shader(original,{cascadedSunShadows:1}));
});

async function ownerFixture({proOnly=true}={}){
  const writes=[],buffers=[],textures=[],groups=[],pipelines=[],renders=[],layouts=[];
  const device={createSampler:()=>({}),createBindGroupLayout(x){layouts.push(x);return x;},createPipelineLayout:x=>x,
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
  const owner=await ctx.window.EngineCharacterPass.createWebGPUPass(device,'rgba16float',{proOnly});
  owner.setTextureViews({color:{},normal:{},metallic:{},roughness:{}});
  await owner.uploadMesh({vertexCount:3,indexCount:3,indices:new Uint16Array([0,1,2])});
  const encoder={beginRenderPass(){const r={groups:[]};renders.push(r);return {setPipeline(x){r.pipeline=x;},
    setBindGroup(i,g){r.groups[i]=g;},setViewport(){},setScissorRect(){},setVertexBuffer(){},setIndexBuffer(){},drawIndexed(){},end(){}};}};
  const state={viewProjMatrix:identity,modelMatrix:identity,positions:new Float32Array(9),normals:new Float32Array(9),uvs:new Float32Array(6)};
  const targets={characterDepthView:{},fxColorView:{},gbufHit0View:{},gbufHit2View:{}};
  const draw=(lighting,extra={},pro=targets)=>owner.draw(encoder,{}, {},state,{x:0,y:0,width:2,height:2},
    {sunDir:{x:.3,y:1,z:.2},sunIntensity:0,rawDirectSun:12,ambient:.25,
      localLights:[{intensity:5,color:{r:1,g:1,b:1}}],...extra},null,pro,targets.characterDepthView,null,lighting);
  return {owner,device,writes,buffers,textures,groups,pipelines,renders,layouts,draw};
}

test('actual owner optional preparation locks 320B/binding2 and snapshots independent per-view packets',async()=>{
  const f=await ownerFixture(),{owner}=f;
  const prep=owner.prepareForestLighting({cascadedSunShadows:true});
  assert.equal(owner.prepareForestLighting({cascadedSunShadows:true}),prep);await prep;
  await assert.rejects(owner.prepareForestLighting(),/capability/);
  await assert.rejects(owner.prepareForestLighting({cascadedSunShadows:1}),/Boolean/);
  assert.equal(owner.forestLightingReady(),true);
  const layout=f.layouts.find(x=>x.entries[0]?.buffer?.minBindingSize===320);
  assert.deepEqual(Array.from(layout.entries,e=>e.binding),[0,1,2]);
  assert.equal(layout.entries[2].texture.sampleType,'depth');
  const packet=pack({...input,cascadedSunShadows:true}),farView={},nearView={};owner.beginFrame();
  f.draw({packet,view:farView,nearView});packet[76]=0;f.draw({packet});
  const uploads=f.writes.filter(w=>w.buffer.size===320);assert.equal(uploads.length,2);
  assert.notEqual(uploads[0].buffer,uploads[1].buffer);assert.equal(uploads[0].data[76],1);assert.equal(uploads[1].data[76],0);
  assert.equal(f.renders[0].groups[1].entries[1].resource,farView);assert.equal(f.renders[0].groups[1].entries[2].resource,nearView);
  for(const index of [1,2])assert.equal(f.renders[1].groups[1].entries[index].resource.texture.format,'depth32float');
  assert.throws(()=>f.draw({packet:pack(input)}),/ABI/);
  const poisoned=new Float32Array(80);poisoned[79]=NaN;assert.throws(()=>f.draw({packet:poisoned}),/ABI/);
  owner.dispose();assert.ok(uploads.every(w=>w.buffer.dead));assert.ok(f.textures.find(t=>t.format==='depth32float').dead);
  await assert.rejects(owner.prepareForestLighting({cascadedSunShadows:true}),/closed/);
});

test('owner Sun intensity is independent from shadow/fog gates and never scales ambient/headlamp',async()=>{
  const f=await ownerFixture();await f.owner.prepareForestLighting({cascadedSunShadows:true});f.owner.beginFrame();
  for(const rawDirectSun of [0,12])for(const shadows of [false,true])for(const fog of [false,true]){
    const packet=pack({...input,shadows,fog,cascadedSunShadows:true});f.draw({packet},{rawDirectSun});
    const uniform=f.writes.filter(w=>w.buffer.size===512).at(-1).data;
    assert.equal(uniform[35],rawDirectSun);assert.equal(uniform[37],.25);assert.equal(uniform[43],5);
    const receiver=f.writes.filter(w=>w.buffer.size===320).at(-1).data;
    assert.equal(receiver[32],Number(shadows));assert.equal(receiver[76],Number(shadows));assert.equal(receiver[57],Number(fog));
  }
  f.owner.dispose();
  const legacy=await ownerFixture();await legacy.owner.prepareForestLighting();legacy.owner.beginFrame();
  legacy.draw({packet:pack(input)});assert.equal(legacy.renders.at(-1).groups[1].layout.entries[0].buffer.minBindingSize,240);
  assert.equal(legacy.renders.at(-1).groups[1].entries.length,2);
  await assert.rejects(legacy.owner.prepareForestLighting({cascadedSunShadows:true}),/capability/);legacy.owner.dispose();
});

test('optional owner preparation failure/retry and close-during-compile do not publish/leak a cascade layout',async()=>{
  const f=await ownerFixture({proOnly:false}),compile=f.device.createRenderPipelineAsync;
  f.device.createRenderPipelineAsync=async()=>{throw Error('injected cascade compile failure');};
  let count=f.textures.length;
  await assert.rejects(f.owner.prepareForestLighting({cascadedSunShadows:true}),/injected/);
  assert.equal(f.owner.forestLightingReady(),false);assert.equal(f.textures.length,count);
  f.device.createRenderPipelineAsync=compile;await f.owner.prepareForestLighting({cascadedSunShadows:true});
  f.owner.beginFrame();f.draw({packet:pack({...input,cascadedSunShadows:true})},{},null);
  assert.equal(f.renders.at(-1).pipeline.fragment.entryPoint,'fsMain');f.owner.dispose();
  const closing=await ownerFixture();let resume;closing.device.createRenderPipelineAsync=()=>new Promise(resolve=>{resume=resolve;});
  const preparation=closing.owner.prepareForestLighting({cascadedSunShadows:true});count=closing.textures.length;
  closing.owner.dispose();resume({});await assert.rejects(preparation,/closed during/);
  assert.equal(closing.textures.length,count);assert.equal(closing.owner.forestLightingReady(),false);
});

test('GPU tool optional mode is source-pinned and retains static default/six controls without executing GPU',()=>{
  const source=read('tools/forest-character-lighting-gpu.mjs');
  for(const pattern of [/backend='d3d12',mode='static'/,/mode==='cascaded'/,/nearShadow:shadow\?\.near,cascadedSunShadows:true/,
    /prepareForestLighting\(\{cascadedSunShadows:true\}\)/,/createCascadedSunShadowPass\(ownerDevice\)/,
    /resolution:1024/,/Full caster Z retained/,/nearView:shadow\?\.near.view/,
    /reads.nearShadow=capture/,/packet.byteLength,cascadedSunShadows\?320:240/,
    /'engine\/render\/cascaded-sun-shadow-receiver.mjs'/,/'shaders\/webgpu\/cascaded-sun-shadow.mjs'/])assert.match(source,pattern);
  assert.equal((source.match(/\{name:'/g)||[]).length,6);
});
