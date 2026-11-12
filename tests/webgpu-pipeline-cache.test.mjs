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
 assert.equal(c.snapshot(d).pendingHits,1);assert.equal(c.snapshot(d).readyHits,1);
 assert.equal(c.snapshot(d).moduleRequests,1);assert.equal(c.snapshot(d).pipelineRequests,1);
 assert.equal(c.snapshot(d).activeBuilds,0);assert.equal(c.snapshot(d).peakActiveBuilds,1);
});
test('source, entry, constants, layout and device changes cannot collide',async()=>{
 const c=cache(10),d=device(),other=device();
 const base=await c.getCompute(d,request());
 for(const r of [request('different'),request('source',{entryPoint:'other'}),request('source',{constants:{A:1}}),
  request('source',{bindGroups:[{entries:[{binding:0,visibility:4,buffer:{type:'storage'}}]}]})])
  assert.notEqual(await c.getCompute(d,r),base);
 assert.notEqual(await c.getCompute(other,request()),base);assert.equal(d.calls.pipelines,5);
});
test('different entry points share one validated source module, not pipeline identity',async()=>{
 const c=cache(2),d=device();
 const a=c.getCompute(d,request('shared',{entryPoint:'first'}));
 const b=c.getCompute(d,request('shared',{entryPoint:'second'}));
 assert.notEqual(await a,await b);assert.equal(d.calls.modules,1);assert.equal(d.calls.pipelines,2);
 await c.getCompute(d,request('other'));
 await c.getCompute(d,request('shared',{entryPoint:'first'}));
 assert.equal(d.calls.modules,2,'remaining second entry pins shared module through LRU eviction');
 await c.getCompute(d,request('third'));
 await c.getCompute(d,request('fourth'));
 await c.getCompute(d,request('shared'));
 assert.equal(d.calls.modules,5,'unreferenced source module is released and must be recreated');
});

test('failed shared module diagnostics reject all entries and are retriable',async()=>{
 const c=cache(2),d=device();let modules=0,release;
 d.createShaderModule=()=>{modules++;return{getCompilationInfo:()=>new Promise(resolve=>{release=resolve;})};};
 const a=c.getCompute(d,request('shared',{entryPoint:'first'}));
 const b=c.getCompute(d,request('shared',{entryPoint:'second'}));
 const rejected=[assert.rejects(a,/invalid module/),assert.rejects(b,/invalid module/)];
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 release({messages:[{type:'error',message:'invalid module'}]});await Promise.all(rejected);
 assert.equal(modules,1);assert.equal(d.calls.pipelines,0);assert.equal(c.snapshot(d).entries,0);
 const retry=c.getCompute(d,request('shared'));
 release=null;
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 release({messages:[]});await retry;assert.equal(modules,2);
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
 assert.equal(c.snapshot(d).evictions,2);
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
 assert.equal(c.snapshot(d).activeBuilds,2);assert.equal(c.snapshot(d).peakActiveBuilds,2);
 assert.equal(c.snapshot(d).uncachedBuilds,1);assert.equal(c.snapshot(d).evictions,0);
 waiters[1]();await overflow;assert.equal(c.snapshot(d).entries,1);
 waiters[0]();await first;assert.equal(await c.getCompute(d,request('a')),await first);
 assert.equal(c.snapshot(d).entries,1);assert.equal(c.snapshot(d).layouts,1);
 assert.equal(c.snapshot(d).activeBuilds,0);
});
test('identical overflow builds share work and guards but are not retained when ready',async()=>{
 const c=cache(1),d=device(),waiters=[];
 d.createComputePipelineAsync=descriptor=>{d.calls.pipelines++;return new Promise(resolve=>waiters.push(()=>resolve({descriptor})));};
 const first=c.getCompute(d,request('a'));
 let open=true;
 const overflow=c.getCompute(d,request('b',{assertOpen(){if(!open)throw Error('closed');}}));
 open=false;
 const shared=c.getCompute(d,request('b'));
 assert.equal(overflow,shared);
 while(waiters.length<2)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(d.calls.modules,2);assert.equal(d.calls.pipelines,2);
 assert.equal(c.snapshot(d).entries,1);assert.equal(c.snapshot(d).uncachedBuilds,1);
 assert.equal(c.snapshot(d).pendingHits,1);
 waiters[1]();await shared;
 const retry=c.getCompute(d,request('b'));
 assert.notEqual(retry,shared);
 while(waiters.length<3)await new Promise(resolve=>setImmediate(resolve));
 waiters[2]();await retry;waiters[0]();await first;
 assert.equal(c.snapshot(d).activeBuilds,0);assert.equal(c.snapshot(d).layouts,1);
});

test('overflow validation failure drains shared work and permits a fresh request',async()=>{
 const c=cache(1),d=device(),held=d.hold();
 const first=c.getCompute(d,request('a'));
 while(!held.resolve)await new Promise(resolve=>setImmediate(resolve));
 const finish=held.resolve;
 const overflow=c.getCompute(d,request('b',{assertOpen(){throw Error('overflow closed');}}));
 const shared=c.getCompute(d,request('b',{assertOpen(){throw Error('also closed');}}));
 assert.equal(overflow,shared);await assert.rejects(shared,/overflow closed/);
 assert.equal(d.calls.modules,1);assert.equal(c.snapshot(d).activeBuilds,1);
 finish();await first;
 d.createComputePipelineAsync=async descriptor=>{d.calls.pipelines++;return{descriptor};};
 await c.getCompute(d,request('b'));
 assert.equal(d.calls.pipelines,2);assert.equal(c.snapshot(d).activeBuilds,0);
});

test('retirement rejects cached and shared overflow results without retaining layouts',async()=>{
 const c=cache(1),d=device(),waiters=[];
 d.createComputePipelineAsync=descriptor=>new Promise(resolve=>waiters.push(()=>resolve({descriptor})));
 const first=c.getCompute(d,request('a'));
 const overflow=c.getCompute(d,request('b'));
 assert.equal(overflow,c.getCompute(d,request('b')));
 while(waiters.length<2)await new Promise(resolve=>setImmediate(resolve));
 c.retire(d);
 const rejected=[assert.rejects(first,/retired/),assert.rejects(overflow,/retired/)];
 waiters.forEach(resolve=>resolve());await Promise.all(rejected);
 assert.equal(c.snapshot(d).activeBuilds,0);assert.equal(c.snapshot(d).entries,0);
 assert.equal(c.snapshot(d).layouts,0);assert.equal(c.snapshot(d).rejectedBuilds,2);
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
 assert.equal(c.snapshot(d).moduleRequests,1);assert.equal(c.snapshot(d).pipelineRequests,0);
 assert.equal(c.snapshot(d).rejectedBuilds,1);assert.equal(c.snapshot(d).activeBuilds,0);
 open=true;await c.getCompute(d,request('source'));
 assert.equal(d.calls.pipelines,1);
});

test('a live pending consumer survives retirement of the first scene owner',async()=>{
 const c=cache(),d=device();let finish,entered;
 const validation=new Promise(resolve=>{finish=resolve;});
 const ready=new Promise(resolve=>{entered=resolve;});
 d.createShaderModule=()=>{d.calls.modules++;return{getCompilationInfo:()=>{entered();return validation;}};};
 let firstOpen=true;
 const first=c.getCompute(d,request('shared',{assertOpen(){if(!firstOpen)throw Error('first closed');}}));
 await ready;firstOpen=false;
 const second=c.getCompute(d,request('shared',{assertOpen(){}}));
 assert.equal(first,second);finish({messages:[]});
 const pipeline=await second;
 assert.equal(await c.getCompute(d,request('shared')),pipeline);
 assert.equal(d.calls.modules,1);assert.equal(d.calls.pipelines,1);
 assert.equal(c.snapshot(d).rejectedBuilds,0);
});

test('all closed shared consumers still stop before expensive pipeline creation',async()=>{
 const c=cache(),d=device();let finish,entered;
 const ready=new Promise(resolve=>{entered=resolve;});
 d.createShaderModule=()=>({getCompilationInfo:()=>{entered();return new Promise(resolve=>{finish=resolve;});}});
 let open=true;
 const guard=()=>{if(!open)throw Error('all closed');};
 const first=c.getCompute(d,request('shared',{assertOpen:guard}));
 await ready;const second=c.getCompute(d,request('shared',{assertOpen:()=>guard()}));
 assert.equal(first,second);open=false;finish({messages:[]});
 await assert.rejects(first,/all closed/);
 assert.equal(d.calls.pipelines,0);assert.equal(c.snapshot(d).entries,0);
});

test('an unconditional pending consumer keeps an immutable pipeline request alive',async()=>{
 const c=cache(),d=device();
 const first=c.getCompute(d,request('shared',{assertOpen(){throw Error('closed');}}));
 const second=c.getCompute(d,request('shared'));
 assert.equal(first,second);await second;assert.equal(d.calls.pipelines,1);
});

test('invalid or asynchronous guards never count as a live consumer',async()=>{
 const c=cache(),d=device();
 assert.throws(()=>c.getCompute(d,request('bad',{assertOpen:true})),/Synchronous/);
 await assert.rejects(c.getCompute(d,request('async',{assertOpen:async()=>{throw Error('async closed');}})),/Synchronous/);
 assert.equal(d.calls.modules,0);assert.equal(d.calls.pipelines,0);
});

test('a consumer cannot bypass device retirement from inside its assertion',async()=>{
 const c=cache(),d=device();
 await assert.rejects(c.getCompute(d,request('retiring',{assertOpen(){c.retire(d);}})),/retired/);
 assert.equal(d.calls.modules,0);assert.equal(d.calls.pipelines,0);
});

test('cancellation during uninterruptible pipeline creation retains reusable result',async()=>{
 const c=cache(),d=device(),held=d.hold();let open=true;
 const pending=c.getCompute(d,request('shared',{assertOpen(){if(!open)throw Error('closed');}}));
 while(!held.resolve)await new Promise(resolve=>setImmediate(resolve));
 open=false;held.resolve();const pipeline=await pending;
 assert.equal(await c.getCompute(d,request('shared')),pipeline);
 assert.equal(d.calls.pipelines,1);
});

test('diagnostics are frozen value snapshots and do not acquire or compile a device',async()=>{
 const c=cache(),d=device(),empty=c.snapshot(d);
 assert.equal(Object.isFrozen(empty),true);assert.equal(empty.activeBuilds,0);
 assert.equal(empty.moduleRequests,0);assert.equal(d.calls.modules,0);
 await c.getCompute(d,request());
 const ready=c.snapshot(d);
 assert.equal(Object.isFrozen(ready),true);assert.equal(empty.misses,0);
 assert.equal(ready.misses,1);assert.equal(ready.pipelineRequests,1);
 c.snapshot(d);assert.equal(d.calls.modules,1);assert.equal(d.calls.pipelines,1);
});

test('rejected diagnostics distinguish validation from pipeline invocation and drain every build',async()=>{
 const c=cache(),d=device();
 d.createShaderModule=()=>{throw Error('module rejected');};
 await assert.rejects(c.getCompute(d,request()),/module rejected/);
 let status=c.snapshot(d);
 assert.equal(status.moduleRequests,1);assert.equal(status.pipelineRequests,0);
 assert.equal(status.rejectedBuilds,1);assert.equal(status.activeBuilds,0);
 const other=device();other.reject(true);
 await assert.rejects(c.getCompute(other,request()),/pipeline rejected/);
 status=c.snapshot(other);
 assert.equal(status.moduleRequests,1);assert.equal(status.pipelineRequests,1);
 assert.equal(status.rejectedBuilds,1);assert.equal(status.activeBuilds,0);
 assert.equal(c.snapshot(d).rejectedBuilds,1);
});

test('retirement retains live-build accounting until actual pending work settles',async()=>{
 const c=cache(),d=device(),held=d.hold(),pending=c.getCompute(d,request());
 while(!held.resolve)await new Promise(resolve=>setImmediate(resolve));
 c.retire(d);
 assert.equal(c.snapshot(d).pending,0);assert.equal(c.snapshot(d).activeBuilds,1);
 held.resolve();await assert.rejects(pending,/retired/);
 assert.equal(c.snapshot(d).activeBuilds,0);assert.equal(c.snapshot(d).rejectedBuilds,1);
 const next=device();assert.equal(c.snapshot(next).rejectedBuilds,0);
});

test('synchronous sparse descriptor rejection neither starts a build nor evicts ready work',async()=>{
 const c=cache(1),d=device();await c.getCompute(d,request());
 const before=c.snapshot(d);
 assert.throws(()=>c.getCompute(d,request('invalid',{bindGroups:Array(2)})),/JSON|Unexpected/);
 assert.deepEqual(c.snapshot(d),before);
 assert.equal(await c.getCompute(d,request()) instanceof Object,true);
 assert.equal(d.calls.pipelines,1);
});
