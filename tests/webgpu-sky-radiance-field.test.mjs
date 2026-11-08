import test from 'node:test';
import assert from 'node:assert/strict';
import {createWebGPUSkyRadianceField,packSkyRadianceFieldBake} from '../rhi/webgpu-sky-radiance-field.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const h=await loadRayTransport('glass');
const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,
 orbitalGeometry:false,primaryWater:false,globalRelief:false,cloudTransport:false,lineLighting:false,
 pointDiffuseSky:true,physicalIndirect:true,pruneStageFunctions:false});
const descriptor=()=>({enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
 bodyId:'earth',modelRevision:'test-v1',bodyCenter:[0,-6371000,0],radius:6371000,
 anchor:[0,100,0],east:[1,0,0],up:[0,1,0],north:[0,0,1],sunDirection:[0,1,0],
 sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function mock({submission=async()=>{},compiler=async()=>({})}={}){
 const buffers=[],textures=[],writes=[],pipelines=[],submissions=[];
 const device={
  queue:{writeBuffer(buffer,offset,data){writes.push({buffer,offset,data:new Uint8Array(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength))});},onSubmittedWorkDone:async()=>{}},
  createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>({descriptor}),createBindGroup:descriptor=>({descriptor}),
  createBuffer(descriptor){const b={descriptor,destroyed:0,destroy(){this.destroyed++;}};buffers.push(b);return b;},
  createTexture(descriptor){const t={descriptor,destroyed:0,createView(){return {texture:this};},destroy(){this.destroyed++;}};textures.push(t);return t;},
  createCommandEncoder(){return {beginComputePass(){return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};},finish(){return {};}};},
 };
 const owner=createWebGPUSkyRadianceField({device,canonical,
  selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource,revision:'test-v1',
  compile:async request=>{pipelines.push(request);return compiler(request);},
  submit:async encoder=>{submissions.push(encoder);await submission(encoder);},
 });
 return {owner,device,buffers,textures,writes,pipelines,submissions};
}

test.before(()=>{
 globalThis.GPUShaderStage={COMPUTE:4};globalThis.GPUBufferUsage={COPY_DST:8,UNIFORM:64,STORAGE:128};
 globalThis.GPUTextureUsage={COPY_SRC:1,TEXTURE_BINDING:4,STORAGE_BINDING:8};
});
test.after(()=>{delete globalThis.GPUShaderStage;delete globalThis.GPUBufferUsage;delete globalThis.GPUTextureUsage;});

test('anchor-relative bake packets preserve F64 altitude, frame and actual atmosphere values',()=>{
 const s=descriptor();s.bodyCenter=[1e9,-6371000,2e9];s.anchor=[1e9,.013,2e9];
 const p=packSkyRadianceFieldBake(s);
 assert.equal(p.frame.byteLength,512);assert.equal(p.config.byteLength,64);
 assert.equal(p.frame[59],Math.fround(Math.hypot(...s.bodyCenter.map((v,i)=>v-s.anchor[i]))-s.radius));
 assert.equal(p.frame[59],Math.fround(.013000000268220901));
 const premature=Math.hypot(...s.bodyCenter.map((v,i)=>Math.fround(Math.fround(v)-Math.fround(s.anchor[i]))))-s.radius;
 assert.equal(premature,0);assert.notEqual(p.frame[59],premature,'Planet-scale F32 subtraction loses centimetre altitude');
 assert.equal(p.frame[89],s.radius);assert.deepEqual([...p.config.slice(0,4)],[0,0,0,0]);
 assert.deepEqual([...p.config.slice(4,7)],s.east);assert.equal(p.frame[43],36);
 assert.equal(p.frame[46],1);assert.equal(p.frame[47],1);assert.equal(p.frame[48],1);
 assert.equal(packSkyRadianceFieldBake({...s,indirectEnabled:false}),null);
 assert.throws(()=>packSkyRadianceFieldBake({...s,anchor:[1e100,0,0]}),/overflows/);
});

test('feature absence allocates nothing; first ready bake owns three immutable buffers and one table',async()=>{
 const m=mock(),s=descriptor();m.owner.set({...s,enabled:false});await m.owner.idle();
 assert.equal(m.pipelines.length,0);assert.equal(m.textures.length,0);assert.equal(m.buffers.length,0);
 m.owner.set(s);await m.owner.idle();
 assert.equal(m.pipelines.length,1);assert.equal(m.textures.length,1);assert.equal(m.submissions.length,1);
 assert.deepEqual(m.buffers.map(b=>b.descriptor.size),[512,64,512]);assert.ok(m.buffers.every(b=>b.destroyed===1));
 assert.equal(m.textures[0].destroyed,0);const lease=m.owner.acquire(s);assert.ok(lease);
 const sceneLayout=m.pipelines[0].layout.descriptor.bindGroupLayouts[0];
 assert.deepEqual(sceneLayout.descriptor.entries.map(e=>e.binding),[0,16]);
 m.owner.set({...s});await m.owner.idle();assert.equal(m.pipelines.length,1);assert.equal(m.submissions.length,1);
 m.owner.set({...s,sunIntensity:18});await m.owner.idle();assert.equal(m.pipelines.length,1);assert.equal(m.submissions.length,2);
 assert.equal(m.textures[0].destroyed,0,'Old submitted consumer remains pinned');
 lease.release();await m.owner.idle();assert.equal(m.textures[0].destroyed,1);
 await m.owner.dispose();assert.ok(m.textures.every(t=>t.destroyed===1));
});

test('pending submission cannot publish and an aborted bake cleans after its fence',async()=>{
 const gate=deferred();let submitted=0;
 const m=mock({submission:async()=>{submitted++;if(submitted===1)await gate.promise;}}),s=descriptor();
 m.owner.set(s);await tick();assert.equal(submitted,1);assert.equal(m.owner.acquire(s),null);
 m.owner.set({...s,sunIntensity:18});await tick();assert.equal(m.textures.length,1);
 assert.ok(m.buffers.every(b=>b.destroyed===0));gate.resolve();await m.owner.idle();
 assert.equal(m.textures.length,2);assert.equal(m.textures[0].destroyed,1);
 assert.ok(m.buffers.every(b=>b.destroyed===1));assert.ok(m.owner.acquire(s)===null);await m.owner.dispose();
});

test('synchronous cancellation before preparation avoids pipeline and resource creation',async()=>{
 const m=mock(),s=descriptor();m.owner.set(s);m.owner.set({...s,atmosphereEnabled:false});await m.owner.idle();
 assert.equal(m.pipelines.length,0);assert.equal(m.textures.length,0);assert.equal(m.buffers.length,0);await m.owner.dispose();
});

test('submission failure cleans unpublished resources and compiler failure requires explicit retry',async()=>{
 const m=mock({submission:async()=>{throw Error('submit failed');}}),s=descriptor();m.owner.set(s);await m.owner.idle();
 assert.equal(m.owner.status().phase,'failed');assert.equal(m.owner.acquire(s),null);
 assert.ok(m.buffers.every(b=>b.destroyed===1));assert.ok(m.textures.every(t=>t.destroyed===1));await m.owner.dispose();
 let attempts=0;const n=mock({compiler:async()=>{if(++attempts===1)throw Error('compile failed');return {};}});
 n.owner.set(s);await n.owner.idle();assert.equal(n.owner.status().phase,'failed');assert.equal(n.textures.length,0);
 n.owner.set({...s});await tick();assert.equal(attempts,1);n.owner.retry();await n.owner.idle();assert.equal(attempts,2);
 assert.equal(n.owner.status().phase,'ready');await n.owner.dispose();
});

test('source revision mismatch fails before requesting GPU work',async()=>{
 const m=mock();assert.throws(()=>m.owner.set({...descriptor(),modelRevision:'wrong'}),/revision mismatch/);
 assert.equal(m.pipelines.length,0);assert.equal(m.buffers.length,0);await m.owner.dispose();
});

test('failed final completion never publishes an allocation and all buffers are cleaned',async()=>{
 const m=mock(),s=descriptor();m.device.queue.onSubmittedWorkDone=async()=>{throw Error('queue failed');};
 m.owner.set(s);await m.owner.idle();assert.equal(m.owner.status().phase,'failed');
 assert.equal(m.owner.acquire(s),null);assert.ok(m.textures.every(t=>t.destroyed===1));
 assert.ok(m.buffers.every(b=>b.destroyed===1));await m.owner.dispose();
});
