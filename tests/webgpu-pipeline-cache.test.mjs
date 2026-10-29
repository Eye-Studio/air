import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../rhi/webgpu-pipeline-cache.js',import.meta.url),'utf8');
function cache(capacity=2){const context={window:{}};vm.runInNewContext(source,context);return context.window.EngineWebGPUPipelineCache.create({capacity});}
const request=(code='source',extra={})=>({code,entryPoint:'main',bindGroups:[{entries:[]}],...extra});
function device(){
 let lose,finish,fail=false;const calls={layouts:0,modules:0,pipelines:0};
 const gpu={calls,lost:new Promise(resolve=>{lose=resolve;}),
  createBindGroupLayout:x=>{calls.layouts++;return{descriptor:x};},createPipelineLayout:x=>x,
  createShaderModule:()=>{calls.modules++;return{getCompilationInfo:async()=>({messages:[]})};},
  createComputePipelineAsync:async descriptor=>{calls.pipelines++;if(fail)throw Error('pipeline rejected');return finish?await new Promise(resolve=>finish.resolve=()=>resolve({descriptor})): {descriptor};},
  lose:()=>lose(),reject:value=>{fail=value;},hold:()=>{finish={};return finish;}};
 return gpu;
}
test('same exact contract shares pending and ready pipeline promises without scene resources',async()=>{
 const c=cache(),d=device(),a=c.getCompute(d,request()),b=c.getCompute(d,request());
 assert.equal(a,b);const p=await a;assert.equal(await c.getCompute(d,request()),p);
 assert.equal(d.calls.pipelines,1);assert.equal(c.snapshot(d).hits,2);
 assert.equal(d.calls.layouts,1);
});
test('source, entry, constants, layout and device changes cannot collide',async()=>{
 const c=cache(10),d=device(),other=device();
 const base=await c.getCompute(d,request());
 for(const r of [request('different'),request('source',{entryPoint:'other'}),request('source',{constants:{A:1}}),
  request('source',{bindGroups:[{entries:[{binding:0,visibility:4,buffer:{type:'storage'}}]}]})])
  assert.notEqual(await c.getCompute(d,r),base);
 assert.notEqual(await c.getCompute(other,request()),base);assert.equal(d.calls.pipelines,5);
});
test('descriptor key ordering is stable and caller mutation cannot change pending input',async()=>{
 const c=cache(),d=device(),groups=[{entries:[{binding:0,visibility:4,buffer:{type:'storage'}}]}];
 const pending=c.getCompute(d,request('source',{bindGroups:groups}));groups[0].entries[0].binding=3;
 const p=await pending;assert.equal(p.descriptor.layout.bindGroupLayouts[0].descriptor.entries[0].binding,0);
 assert.equal(await c.getCompute(d,request('source',{bindGroups:[{entries:[{buffer:{type:'storage'},visibility:4,binding:0}]}]})),p);
});
test('failures are evicted, never reused as successful pipelines',async()=>{
 const c=cache(),d=device();d.reject(true);await assert.rejects(c.getCompute(d,request()),/rejected/);
 assert.equal(c.snapshot(d).entries,0);d.reject(false);await c.getCompute(d,request());assert.equal(d.calls.pipelines,2);
});
test('LRU bounds completed pipelines and their layout registry',async()=>{
 const c=cache(2),d=device();await c.getCompute(d,request('a'));await c.getCompute(d,request('b'));
 await c.getCompute(d,request('a'));await c.getCompute(d,request('c'));await c.getCompute(d,request('b'));
 assert.equal(d.calls.pipelines,4);assert.equal(c.snapshot(d).entries,2);
 for(let i=0;i<10;i++)await c.getCompute(d,request('a',{bindGroups:[{entries:[{binding:i,visibility:4,buffer:{type:'storage'}}]}]}));
 assert.equal(c.snapshot(d).layouts,2);
});
test('retirement invalidates cached and late pipeline results before publication',async()=>{
 const c=cache(),d=device(),held=d.hold(),pending=c.getCompute(d,request());
 while(!held.resolve)await new Promise(resolve=>setImmediate(resolve));
 c.retire(d);held.resolve();await assert.rejects(pending,/retired/);
 assert.equal(c.snapshot(d).entries,0);assert.throws(()=>c.getCompute(d,request()),/retired/);
});
test('all-pending capacity overflow remains uncached and settles without dropping pending entries',async()=>{
 const c=cache(1),d=device(),waiters=[];
 d.createComputePipelineAsync=descriptor=>{d.calls.pipelines++;return new Promise(resolve=>waiters.push(()=>resolve({descriptor})));};
 const first=c.getCompute(d,request('a')),same=c.getCompute(d,request('a'));
 const overflow=c.getCompute(d,request('b'));
 assert.equal(first,same);
 while(waiters.length<2)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(c.snapshot(d).entries,1);assert.equal(c.snapshot(d).pending,1);
 waiters[1]();await overflow;assert.equal(c.snapshot(d).entries,1);
 waiters[0]();await first;assert.equal(await c.getCompute(d,request('a')),await first);
 assert.equal(c.snapshot(d).entries,1);assert.equal(c.snapshot(d).layouts,1);
});
test('device loss evicts entries and cannot spill into a replacement device',async()=>{
 const c=cache(),d=device();await c.getCompute(d,request());d.lose();await Promise.resolve();
 assert.equal(c.snapshot(d).entries,0);assert.throws(()=>c.getCompute(d,request()),/retired/);
 const replacement=device();await c.getCompute(replacement,request());assert.equal(replacement.calls.pipelines,1);
});
test('invalid descriptors and capacities fail before compiling',()=>{
 for(const n of [0,-1,1.5,NaN])assert.throws(()=>cache(n));
 const c=cache(),d=device();
 for(const extra of [{code:''},{entryPoint:''},{bindGroups:null},{constants:{x:NaN}},{constants:{x:()=>{}}}])
  assert.throws(()=>c.getCompute(d,request('source',extra)));
 assert.equal(d.calls.pipelines,0);
});

test('scene retirement during module validation cannot admit a new GPU pipeline', async()=>{
 const c=cache(),d=device();let finish,entered;
 const validation=new Promise(resolve=>{finish=resolve;});
 const ready=new Promise(resolve=>{entered=resolve;});
 d.createShaderModule=()=>({getCompilationInfo:()=>{entered();return validation;}});
 let open=true;
 const pending=c.getCompute(d,request('source',{assertOpen(){if(!open)throw Error('scene closed');}}));
 await ready;open=false;finish({messages:[]});
 await assert.rejects(pending,/scene closed/);
 assert.equal(d.calls.pipelines,0);assert.equal(c.snapshot(d).entries,0);
 open=true;await c.getCompute(d,request('source'));
 assert.equal(d.calls.pipelines,1);
});
