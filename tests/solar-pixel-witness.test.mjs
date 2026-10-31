import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createSolarPixelWitness as create} from '../rhi/solar-pixel-witness.mjs';

globalThis.GPUBufferUsage={MAP_READ:1,COPY_SRC:4,COPY_DST:8,STORAGE:128,UNIFORM:64};
globalThis.GPUMapMode={READ:1};
const context={window:{}};vm.runInNewContext(readFileSync(new URL('../rhi/glass-transport-plan.js',import.meta.url),'utf8'),context);
const plan=context.window.EngineGlassTransportPlan.createPlan({viewWidth:788,viewHeight:559,targetWidth:788,targetHeight:559,
  recordStride:384,tileWidth:256,tileHeight:256});
const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function setup({pending=[],failMap=-1,failCreate=-1,x=346,y=202}={}){
  const buffers=[],events=[];
  const borrowed=(size,seed)=>({size,usage:4,bytes:new Uint8Array(size).fill(seed),destroy(){assert.fail('borrowed source destroyed');}});
  const resources={uniform:borrowed(496,3),terrain:borrowed(32,4),relief:borrowed(64,5)};
  const device={limits:{maxBufferSize:64*1024*1024},queue:{writeBuffer(buffer,offset,bytes){
    events.push(['poison',buffers.indexOf(buffer)]);buffer.bytes.set(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength),offset);
  }},createBuffer(descriptor){
    const index=buffers.length;if(index===failCreate)throw Error('allocation failure');
    const b={size:descriptor.size,usage:descriptor.usage,bytes:new Uint8Array(descriptor.size),mapState:'unmapped',destroyed:0,maps:0,unmaps:0,
      mapAsync(){this.maps++;events.push(['map',index]);this.mapState='pending';
        if(index===failMap){this.mapState='unmapped';return Promise.reject(Error('map failed'));}
        if(pending.includes(index))return new Promise((resolve,reject)=>{
          this.resolve=()=>{this.mapState='mapped';resolve();};this.reject=reject;
        });
        this.mapState='mapped';return Promise.resolve();
      },getMappedRange(){assert.equal(this.mapState,'mapped');return this.bytes.buffer;},
      unmap(){this.unmaps++;if(this.mapState==='pending')this.reject?.(Error('mapping cancelled'));this.mapState='unmapped';},
      destroy(){this.destroyed++;}};
    buffers.push(b);return b;
  }};
  const scratch={size:256*256*384,usage:132,seed:0,destroy(){assert.fail('scratch destroyed');}};
  const commands=[],encoder={copyBufferToBuffer(source,offset,dest,destOffset,size){
    events.push(['copy',source,offset,dest,destOffset,size]);
    commands.push(()=>dest.bytes.set(source===scratch?new Uint8Array(size).fill(scratch.seed):source.bytes.subarray(offset,offset+size),destOffset));
  },lighting(seed){commands.push(()=>{scratch.seed=seed;});},submit(){for(const command of commands.splice(0))command();}};
  const tileIndex=plan.tiles.findIndex(t=>x>=t.x&&x<t.x+t.width&&y>=t.y&&y<t.y+t.height);
  const meta={stageId:'specularLighting',tileIndex,tile:plan.tiles[tileIndex],plan,scratch,parameters:{},recordStride:384};
  const options={device,x,y,resources};
  return {device,buffers,events,resources,scratch,encoder,meta,options,owner:()=>create(options)};
}
function both(s,owner){
  s.encoder.lighting(17);owner.observer('baseline',s.encoder,s.meta);
  s.encoder.lighting(34);owner.observer('candidate',s.encoder,s.meta);
}

test('copies actual row-major witness records and full resources once, poison precedes commands, detached output',async()=>{
  const s=setup(),o=s.owner();
  assert.equal(s.buffers.length,5);assert.ok(s.buffers.every(b=>b.usage===9&&b.bytes.every(v=>v===0xa5)));
  assert.equal(o.observer('baseline',s.encoder,{...s.meta,stageId:'specularSolarLighting'}),false);
  both(s,o);
  const copies=s.events.filter(e=>e[0]==='copy');assert.equal(copies.length,5);
  assert.deepEqual(copies.map(e=>e[2]),[19891968,0,0,0,19891968]);assert.deepEqual(copies.map(e=>e[5]),[384,496,32,64,384]);
  assert.ok(s.events.slice(0,5).every(e=>e[0]==='poison'));assert.ok(s.buffers.every(b=>b.maps===0));
  s.encoder.submit();const result=await o.read();
  assert.equal(result.arms.baseline.tile.recordIndex,51802);assert.equal(result.arms.baseline.offset,19891968);assert.equal(result.x,346);assert.equal(result.y,202);
  assert.equal(result.arms.baseline.tileIndex,s.meta.tileIndex);assert.equal(result.arms.candidate.recordStride,384);
  assert.deepEqual(Object.keys(result).sort(),['arms','resources','x','y']);
  assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.arms)&&Object.isFrozen(result.arms.baseline.tile)&&Object.isFrozen(result.resources));
  assert.ok(result.arms.baseline.record.every(v=>v===17));assert.ok(result.arms.candidate.record.every(v=>v===34));
  for(const name of ['uniform','terrain','relief'])assert.deepEqual(result.resources[name],s.resources[name].bytes);
  assert.ok(s.buffers.every(b=>b.destroyed===1&&b.mapState==='unmapped'));
  result.arms.baseline.record[0]=99;assert.equal(s.buffers[0].bytes[0],17);
  const a=o.dispose();assert.equal(o.dispose(),a);await a;assert.ok(s.buffers.every(b=>b.destroyed===1));
});

test('record zero and partial-edge tile use no reserved offset; out-of-tile stages ignored',async()=>{
  for(const [x,y] of [[0,0],[787,558]]){
    const s=setup({x,y}),o=s.owner();
    const other=plan.tiles.findIndex((_,i)=>i!==s.meta.tileIndex);
    assert.equal(o.observer('baseline',s.encoder,{...s.meta,tileIndex:other,tile:plan.tiles[other]}),false);
    both(s,o);s.encoder.submit();const result=await o.read();
    assert.equal(result.arms.baseline.offset,((y-s.meta.tile.y)*s.meta.tile.width+x-s.meta.tile.x)*384);
    if(x===0)assert.equal(result.arms.baseline.offset,0);await o.dispose();
  }
});

test('missing arms and omitted encoder/copy reject rather than returning old/poison bytes',async()=>{
  const s=setup(),o=s.owner();s.encoder.lighting(17);o.observer('baseline',s.encoder,s.meta);s.encoder.submit();
  await assert.rejects(o.read(),/Missing/);assert.ok(s.buffers.every(b=>b.destroyed===1));
  const omitted=setup(),p=omitted.owner();both(omitted,p);
  await assert.rejects(p.read(),/Unwritten/);assert.ok(omitted.buffers.every(b=>b.destroyed===1));
  // The caller discards the unsubmitted mock encoder, never submits destroyed buffers.
});

test('strict budgets/usage/alignment/coordinates validated before any allocation',()=>{
  const mutations=[o=>o.x=-1,o=>o.y=.5,o=>o.x=Number.MAX_SAFE_INTEGER,o=>o.maxBytes=1,
    o=>o.maxBytes=64*1024*1024+1,o=>o.resources.uniform.size=492,o=>o.resources.terrain.size=7,
    o=>o.resources.relief.size=0,o=>o.resources.relief.usage=128,o=>o.resources.relief.size=64*1024*1024,
    o=>o.device.limits.maxBufferSize=400];
  for(const mutate of mutations){const s=setup();mutate(s.options);assert.throws(()=>create(s.options));assert.equal(s.buffers.length,0);}
  const broken=setup({failCreate:2});assert.throws(()=>broken.owner(),/allocation/);assert.ok(broken.buffers.every(b=>b.destroyed===1));
});

test('duplicate arms, changed encoder/view and malformed compact metadata latch errors',async()=>{
  for(const mutate of [s=>({meta:s.meta,encoder:s.encoder,arm:'baseline'}),
    s=>({meta:s.meta,encoder:{copyBufferToBuffer(){}},arm:'candidate'}),
    s=>({meta:{...s.meta,recordStride:1024},encoder:s.encoder,arm:'candidate'}),
    s=>({meta:{...s.meta,tileIndex:-1},encoder:s.encoder,arm:'candidate'}),
    s=>({meta:{...s.meta,scratch:{size:384,usage:4}},encoder:s.encoder,arm:'candidate'}),
    s=>({meta:s.meta,encoder:s.encoder,arm:'unknown'})]){
    const s=setup(),o=s.owner();s.encoder.lighting(17);o.observer('baseline',s.encoder,s.meta);
    const wrong=mutate(s);assert.throws(()=>o.observer(wrong.arm,wrong.encoder,wrong.meta));
    s.encoder.submit();await assert.rejects(o.read());assert.ok(s.buffers.every(b=>b.destroyed===1));
  }
});

test('map failure drains still-pending siblings before cleanup',async()=>{
  const s=setup({failMap:0,pending:[1]}),o=s.owner();both(s,o);s.encoder.submit();
  const read=o.read();await tick();assert.ok(s.buffers.every(b=>b.destroyed===0));assert.equal(s.buffers[1].mapState,'pending');
  s.buffers[1].resolve();await assert.rejects(read,/map failed/);assert.ok(s.buffers.every(b=>b.destroyed===1&&b.mapState==='unmapped'));
});

test('15s bounded map timeout cancels/drains pending reads with no remaining timer',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const s=setup({pending:[0,1,2,3,4]}),o=s.owner();both(s,o);s.encoder.submit();
  const reading=o.read();await tick();t.mock.timers.tick(15000);await assert.rejects(reading,/timeout/);
  assert.ok(s.buffers.every(b=>b.destroyed===1&&b.mapState==='unmapped'));await o.dispose();t.mock.timers.reset();
});

test('dispose before read or during mappings is idempotent, drains and prevents late results',async()=>{
  const s=setup(),o=s.owner();const stopped=o.dispose();assert.equal(o.dispose(),stopped);await stopped;
  await assert.rejects(o.read(),/disposed/);assert.throws(()=>o.observer('baseline',s.encoder,s.meta),/closed/);
  const p=setup({pending:[0,1]}),owner=p.owner();both(p,owner);p.encoder.submit();const reading=owner.read();await tick();
  await owner.dispose();await assert.rejects(reading);assert.ok(p.buffers.every(b=>b.destroyed===1));
  const immediate=setup({pending:[0,1]}),q=immediate.owner();both(immediate,q);immediate.encoder.submit();
  const early=q.read();await q.dispose();await assert.rejects(early);assert.ok(immediate.buffers.every(b=>b.maps===0&&b.destroyed===1));
});
