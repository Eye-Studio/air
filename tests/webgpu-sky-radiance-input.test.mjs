import test from 'node:test';
import assert from 'node:assert/strict';
import {createWebGPUSkyRadianceInput,packSkyRadianceFieldInput,skyRadianceInputLayoutDescriptor} from '../rhi/webgpu-sky-radiance-input.mjs';

const descriptor=()=>({enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
 bodyId:'earth',modelRevision:'v1',bodyCenter:[0,-6371000,0],radius:6371000,
 anchor:[1e9+.013,100,2e9+.017],east:[1,0,0],up:[0,1,0],north:[0,0,1],sunDirection:[0,1,0],
 sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function mock({ready=true,maxTickets=3}={}){
 const fence=deferred(),lost=deferred(),buffers=[],textures=[];let released=0;
 const device={lost:lost.promise,queue:{writeBuffer(buffer,_offset,data){buffer.data=new Float32Array(data);},onSubmittedWorkDone:()=>fence.promise},
  createBuffer(){const b={destroyed:0,destroy(){this.destroyed++;}};buffers.push(b);return b;},
  createTexture(){const t={destroyed:0,createView(){return {texture:this};},destroy(){this.destroyed++;}};textures.push(t);return t;},
  createBindGroup:descriptor=>({descriptor}),
 };
 const fieldOwner={acquire:()=>ready?{resource:{view:{}},release(){released++;}}:null};
 const owner=createWebGPUSkyRadianceInput({device,fieldOwner,layout:{},maxTickets});
 return {owner,device,fence,lost,buffers,textures,released:()=>released};
}
test.before(()=>{globalThis.GPUShaderStage={COMPUTE:4};globalThis.GPUBufferUsage={UNIFORM:64,COPY_DST:8};globalThis.GPUTextureUsage={TEXTURE_BINDING:4};});
test.after(()=>{delete globalThis.GPUShaderStage;delete globalThis.GPUBufferUsage;delete globalThis.GPUTextureUsage;});

test('consumer packet preserves small relative coordinates and encodes readiness separately from radius',()=>{
 const d=descriptor(),origin=[1e9,99,2e9],p=packSkyRadianceFieldInput(d,origin,.001,true);
 assert.equal(p.byteLength,80);assert.equal(p[0],Math.fround(d.anchor[0]-origin[0]));
 assert.equal(p[1],1);assert.equal(p[2],Math.fround(d.anchor[2]-origin[2]));
 assert.equal(p[16],1);assert.equal(p[17],Math.fround(.001));
 assert.equal(Math.fround(d.anchor[0])-Math.fround(origin[0]),0,'Premature planet-scale F32 loses the receiver offset');
 assert.equal(packSkyRadianceFieldInput({...d,enabled:false},origin,0,false)[16],0);
 assert.throws(()=>packSkyRadianceFieldInput({...d,enabled:false},origin,0,true),/cannot be ready/);
 assert.throws(()=>packSkyRadianceFieldInput(d,origin,-1,true));
 assert.throws(()=>packSkyRadianceFieldInput(d,[0,,0],1,true));
 assert.throws(()=>packSkyRadianceFieldInput(d,[1e100,0,0],1,true),/overflows/);
 assert.deepEqual(skyRadianceInputLayoutDescriptor().entries.map(e=>e.binding),[0,1]);
});

test('submitted ticket pins immutable buffer and field until the actual completion fence',async()=>{
 const m=mock(),input={descriptor:descriptor(),renderOrigin:[1e9,99,2e9],maxDistance:.001};
 const ticket=m.owner.stage(input);assert.equal(ticket.ready,true);assert.equal(m.textures.length,0);
 input.descriptor.anchor[0]+=100;assert.notEqual(m.buffers[0].data[0],100);
 const finished=ticket.submitted();await tick();assert.equal(m.buffers[0].destroyed,0);assert.equal(m.released(),0);
 assert.throws(()=>ticket.abort(),/unsubmitted/);assert.throws(()=>ticket.submitted(),/already/);
 m.fence.resolve();await finished;assert.equal(m.buffers[0].destroyed,1);assert.equal(m.released(),1);
 assert.equal(m.owner.status().liveTickets,0);await m.owner.dispose();
});

test('unready input has explicit zero readiness with a reusable placeholder and bounded staging',async()=>{
 const m=mock({ready:false,maxTickets:1}),input={descriptor:descriptor(),renderOrigin:[1e9,99,2e9]};
 const a=m.owner.stage(input);assert.equal(a.ready,false);assert.equal(a.configuration[16],0);
 assert.equal(m.textures.length,1);assert.equal(m.owner.stage(input),null);
 a.abort();const b=m.owner.stage(input);assert.equal(m.textures.length,1);b.abort();await m.owner.dispose();
 assert.equal(m.textures[0].destroyed,1);assert.ok(m.buffers.every(b=>b.destroyed===1));
});

test('dispose waits for caller to discard unsubmitted commands',async()=>{
 const m=mock(),ticket=m.owner.stage({descriptor:descriptor(),renderOrigin:[0,0,0]});let done=false;
 const disposal=m.owner.dispose().then(()=>{done=true;});await tick();assert.equal(done,false);
 ticket.abort();await disposal;assert.equal(m.released(),1);
 assert.throws(()=>m.owner.stage({descriptor:descriptor(),renderOrigin:[0,0,0]}),/disposed/);
});

test('failed completion quarantines pins until device loss, then reports the failure',async()=>{
 const m=mock(),ticket=m.owner.stage({descriptor:descriptor(),renderOrigin:[0,0,0]});
 const completion=ticket.submitted(),failure=Error('queue failed');m.fence.reject(failure);await tick();
 assert.equal(m.owner.status().liveTickets,1);assert.equal(m.released(),0);assert.equal(m.buffers[0].destroyed,0);
 assert.equal(m.owner.stage({descriptor:descriptor(),renderOrigin:[0,0,0]}),null);
 m.lost.resolve({reason:'destroyed'});await assert.rejects(completion,error=>error===failure);
 assert.equal(m.released(),1);assert.equal(m.buffers[0].destroyed,1);
 await assert.rejects(m.owner.dispose(),AggregateError);
});

test('staging failures release borrowed fields and destroy intermediate uniforms',async()=>{
 const m=mock();m.device.createBindGroup=()=>{throw Error('binding failed');};
 assert.throws(()=>m.owner.stage({descriptor:descriptor(),renderOrigin:[0,0,0]}),/binding failed/);
 assert.equal(m.released(),1);assert.equal(m.buffers[0].destroyed,1);assert.equal(m.owner.status().liveTickets,0);await m.owner.dispose();
});
