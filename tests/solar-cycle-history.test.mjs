import test from 'node:test';
import assert from 'node:assert/strict';
import {createSolarCycleHistory} from '../rhi/solar-cycle-history.mjs';

function fixture() {
  const buffers=[],writes=[];
  let fence=Promise.resolve();
  const device={limits:{maxStorageBufferBindingSize:1024,maxBufferSize:1024},
    createBindGroupLayout:d=>d,createBindGroup:d=>d,
    createBuffer:d=>{const b={...d,destroyed:false,destroy(){this.destroyed=true;}};buffers.push(b);return b;},
    queue:{writeBuffer:(b,o,data)=>writes.push([...data]),onSubmittedWorkDone:()=>fence}};
  return {device,buffers,writes,setFence:p=>{fence=p;},owner:()=>createSolarCycleHistory(device,{width:2,height:3})};
}
const key=()=>new Uint8Array([1,2,3]);

test('pingpong history publishes only after fence and validation, discard preserves input',async()=>{
  const f=fixture(),owner=f.owner(),encoder={};let first,second;
  owner.encode(encoder,key(),resources=>{first=resources;});
  assert.equal(owner.bytes,208);assert.equal(first.previous.size,96);
  assert.notEqual(first.previous,first.next);assert.deepEqual(f.writes[0],[0,1,0,2]);
  assert.throws(()=>owner.encode({},key(),()=>{}),/prior/);
  assert.throws(()=>owner.afterSubmit(encoder),/validation/);
  let finish;f.setFence(new Promise(resolve=>{finish=resolve;}));
  const completion=owner.afterSubmit(encoder,Promise.resolve());
  assert.throws(()=>owner.invalidate(),/Finish/);
  await assert.rejects(owner.dispose(),/Finish/);
  finish();await completion;
  owner.encode(encoder,key(),resources=>{second=resources;});
  assert.equal(second.previous,first.next);assert.equal(second.next,first.previous);
  assert.equal(second.token.phase,1);owner.discard(encoder);
  owner.encode(encoder,key(),resources=>assert.equal(resources.token.phase,1));owner.discard(encoder);
  await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed));
});

test('encode failure remains pending and cannot silently advance history',async()=>{
  const f=fixture(),owner=f.owner(),encoder={};
  assert.throws(()=>owner.encode(encoder,key(),()=>{throw Error('encode failed');}),/encode failed/);
  assert.throws(()=>owner.discard({}),/mismatch/);owner.discard(encoder);
  owner.encode(encoder,key(),({token})=>assert.equal(token.reset,true));owner.discard(encoder);
  owner.invalidate();await owner.dispose();
});

test('failed validation poisons reuse but queue-fenced disposal still releases resources',async()=>{
  const f=fixture(),owner=f.owner(),encoder={};owner.encode(encoder,key(),()=>{});
  await assert.rejects(owner.afterSubmit(encoder,Promise.reject(Error('validation failed'))),/validation failed/);
  assert.throws(()=>owner.encode({},key(),()=>{}),/submission failed/);
  await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed));
});

test('resolved GPU validation error cannot publish and still waits for the queue fence',async()=>{
 const f=fixture(),owner=f.owner(),encoder={};let finish,settled=false;
 const error={message:'GPU validation rejected commands'};
 f.setFence(new Promise(resolve=>{finish=resolve;}));
 owner.encode(encoder,key(),()=>{});
 const completion=owner.afterSubmit(encoder,Promise.resolve(error));
 completion.then(()=>{settled=true;},()=>{settled=true;});
 await Promise.resolve();await Promise.resolve();await Promise.resolve();
 assert.equal(settled,false);await assert.rejects(owner.dispose(),/Finish/);
 assert.ok(f.buffers.every(b=>!b.destroyed));
 finish();await assert.rejects(completion,reason=>reason===error);
 assert.throws(()=>owner.encode({},key(),()=>{}),/submission failed/);
 await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed));
});

test('null WebGPU validation result permits history publication',async()=>{
 const f=fixture(),owner=f.owner(),encoder={};
 owner.encode(encoder,key(),()=>{});await owner.afterSubmit(encoder,Promise.resolve(null));
 owner.encode(encoder,key(),({token})=>assert.equal(token.phase,1));
 owner.discard(encoder);await owner.dispose();
});

test('dimension budget rejects before allocating GPU resources',()=>{
  const f=fixture();
  for(const options of [{width:0,height:1},{width:2,height:NaN},{width:100,height:100},
    {width:2,height:3,maxBytes:207},{width:2.5,height:3}])
    assert.throws(()=>createSolarCycleHistory(f.device,options),/dimensions/);
  assert.equal(f.buffers.length,0);
});

test('partial allocation failure destroys only never-submitted allocations',()=>{
  for(const failAt of [2,3]) {
    const f=fixture(),create=f.device.createBuffer;let calls=0;
    f.device.createBuffer=d=>{if(++calls===failAt)throw Error('allocation failed');return create(d);};
    assert.throws(()=>f.owner(),/allocation failed/);
    assert.equal(f.buffers.length,failAt-1);assert.ok(f.buffers.every(b=>b.destroyed));
  }
});

test('device loss between fence and validation refuses publication',async()=>{
  const f=fixture();let lose,validate;
  f.device.lost=new Promise(resolve=>{lose=resolve;});
  const owner=f.owner(),encoder={};owner.encode(encoder,key(),()=>{});
  const completion=owner.afterSubmit(encoder,new Promise(resolve=>{validate=resolve;}));
  await Promise.resolve();await Promise.resolve();
  lose({message:'test loss'});await Promise.resolve();validate();
  await assert.rejects(completion,/device lost/);
  assert.throws(()=>owner.encode({},key(),()=>{}),/submission failed/);
  assert.ok(f.buffers.every(b=>b.destroyed));await owner.dispose();
});

test('confirmed loss still permits discarding an unsubmitted encoder and disposal',async()=>{
  const f=fixture();let lose;f.device.lost=new Promise(resolve=>{lose=resolve;});
  const owner=f.owner(),encoder={};owner.encode(encoder,key(),()=>{});
  lose({message:'loss before submit'});await Promise.resolve();
  owner.discard(encoder);await owner.dispose();assert.ok(f.buffers.every(b=>b.destroyed));
});

test('packed history uses one storage binding and disjoint alternating ranges',async()=>{
  const f=fixture(),owner=createSolarCycleHistory(f.device,{width:2,height:3,packed:true});
  assert.equal(owner.layout.entries.filter(e=>e.buffer.type.includes('storage')).length,1);
  const encoder={};let first,second;
  owner.encode(encoder,key(),r=>{first=r;});
  assert.equal(first.previous,first.next);assert.equal(first.previousOffset,0);assert.equal(first.nextOffset,96);
  assert.equal(first.previous.size,192);await owner.afterSubmit(encoder,Promise.resolve());
  owner.encode(encoder,key(),r=>{second=r;});
  assert.equal(second.previousOffset,96);assert.equal(second.nextOffset,0);
  assert.deepEqual(f.writes.at(-1),[65537,0,0,2]);owner.discard(encoder);await owner.dispose();
});
