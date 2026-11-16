import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPrimarySkyViewRhiPair} from '../tools/helpers/primary-sky-view-rhi-pair.mjs';
const canonical='fn directMain() { let exactOriginal = 1.0; }';
const candidate='@group(3) @binding(0) var<uniform> primarySkyViewState: vec4f; fn directMain() {}';
const producer='@group(3) @binding(0) var<storage,read_write> primarySkyViewState: vec4f; fn primarySkyViewPrepareMain() {}';
const sha=code=>createHash('sha256').update(code).digest('hex');
function fixture({errors=[],scopeError=null,compileError=null,popError=null,frozenAPI=false}={}) {
  const saved=[],calls=[],compiled=[];
  const pair=createPrimarySkyViewRhiPair({save:async(name,value)=>saved.push({name,value})});
  const original=function(source) {assert.equal(this,window.EnginePrimarySkyView);return {consumer:candidate,producer};};
  const window={EnginePrimarySkyView:{split:original}};
  const originalAPI=window.EnginePrimarySkyView;
  if (frozenAPI) Object.freeze(originalAPI);
  pair.install(window);
  const layout={},consumerPipeline={},producerPipeline={};
  const capture=()=>{
    window.EnginePrimarySkyView.split(canonical,{});
    const module={},prodModule={};pair.module(module,{code:candidate});pair.module(prodModule,{code:producer});
    const desc={layout,compute:{module,entryPoint:'directMain',constants:{quality:2}}};
    pair.pipeline(consumerPipeline,desc);
    pair.pipeline(producerPipeline,{layout:{},compute:{module:prodModule,entryPoint:'primarySkyViewPrepareMain'}});
    return desc;
  };
  const device={pushErrorScope(type){calls.push(['push',type]);},
    async popErrorScope(){calls.push(['pop']);if(popError)throw popError;return scopeError;},
    createShaderModule(desc){calls.push(['module',desc]);const module={getCompilationInfo:async()=>({messages:errors})};
      pair.module(module,desc);return module;},
    async createComputePipelineAsync(desc){calls.push(['compile',desc]);if(compileError)throw compileError;
      const pipeline={};compiled.push({pipeline,desc});pair.pipeline(pipeline,desc);return pipeline;},
  };
  const encoder=()=>{
    const events=[];
    const raw={events,finish(...args){events.push(['finish',...args]);return 'buffer';},
      writeTimestamp(...args){events.push(['timestamp',...args]);},
      beginComputePass(desc){events.push(['begin',desc]);return {
        setPipeline(p){events.push(['pipeline',p]);},setBindGroup(...args){events.push(['bind',...args]);},
        dispatchWorkgroups(...args){events.push(['dispatch',...args]);},
        dispatchWorkgroupsIndirect(...args){events.push(['indirect',...args]);},
        pushDebugGroup(...args){events.push(['debug',...args]);},end(){events.push(['end']);},
      };}};
    return {raw,proxy:pair.interceptEncoder(raw),events};
  };
  return {pair,window,original,originalAPI,capture,device,layout,consumerPipeline,producerPipeline,saved,calls,compiled,encoder};
}

test('captures exact sources and recompiles original using identical explicit consumer layout',async()=>{
  const f=fixture(),desc=f.capture();await f.pair.prepare(f.device);
  assert.equal(f.compiled.length,1);
  assert.equal(f.compiled[0].desc.layout,f.layout);
  assert.equal(f.compiled[0].desc.compute.entryPoint,'directMain');
  assert.deepEqual(f.compiled[0].desc.compute.constants,desc.compute.constants);
  assert.equal(f.calls.find(c=>c[0]==='module')[1].code,canonical);
  assert.deepEqual(f.saved.filter(s=>s.name.endsWith('.wgsl')).map(s=>s.value),[canonical,candidate,producer]);
  assert.deepEqual(f.calls.filter(c=>c[0]==='push'||c[0]==='pop'),[['push','validation'],['pop']]);
  const receipt=await f.pair.receipt();
  assert.equal(receipt.state,'ready');assert.equal(receipt.candidatePipelines,1);
  for(const [name,code] of Object.entries({canonical,candidate,producer})) assert.equal(receipt.sources[name].sha256,sha(code));
  assert.ok(receipt.compilation[0].compileWaitMs>=0);
  assert.match(receipt.timing.suppressedProducerPerPassTimestamps,/INADMISSIBLE/);
  assert.match(receipt.timing.compileWait,/API wall/);
  assert.doesNotThrow(()=>JSON.stringify(receipt));
  assert.ok(!JSON.stringify(receipt).includes('layout'));
});

test('canonical drops whole producer including timestampWrites, swaps consumer and preserves all other commands',async()=>{
  const f=fixture();f.capture();await f.pair.prepare(f.device);f.pair.select('canonical');
  const e=f.encoder(),timestamps={},scene={},group3={},other={};
  e.proxy.writeTimestamp(timestamps,0);
  const no=e.proxy.beginComputePass({label:'Primary sky view prepare 0',timestampWrites:{querySet:timestamps}});
  no.setPipeline(f.producerPipeline);no.setBindGroup(0,scene);no.dispatchWorkgroups(1,1,1);no.end();
  assert.deepEqual(e.events,[['timestamp',timestamps,0]]);
  const descriptor={label:'direct-tiled-light-transport',timestampWrites:{querySet:timestamps}};
  const pass=e.proxy.beginComputePass(descriptor);
  pass.setPipeline(f.consumerPipeline);pass.setBindGroup(3,group3,[256]);pass.dispatchWorkgroups(5,6,1);
  pass.setPipeline(other);pass.dispatchWorkgroupsIndirect(scene,12);pass.end();
  e.proxy.writeTimestamp(timestamps,1);assert.equal(e.proxy.finish(),'buffer');
  assert.equal(e.events[1][1],descriptor);
  assert.deepEqual(e.events[2],['pipeline',f.compiled[0].pipeline]);
  assert.deepEqual(e.events[3],['bind',3,group3,[256]]);
  assert.deepEqual(e.events[4],['dispatch',5,6,1]);
  assert.deepEqual(e.events[5],['pipeline',other]);
  assert.deepEqual(e.events[6],['indirect',scene,12]);
  assert.deepEqual((await f.pair.receipt()).statistics,{suppressedProducer:1,swappedConsumer:1,actualProducer:0});
});

test('candidate uses actual producer and consumer; role is fixed per original encoder',async()=>{
  const f=fixture();f.capture();await f.pair.prepare(f.device);f.pair.select('candidate');
  const e=f.encoder(),descriptor={label:'Primary sky view prepare 1'};
  const p=e.proxy.beginComputePass(descriptor);p.setPipeline(f.producerPipeline);p.dispatchWorkgroups(1,1,1);
  assert.throws(()=>f.pair.select('canonical'),/between-frame/);p.end();
  const c=e.proxy.beginComputePass({label:'ordinary'});c.setPipeline(f.consumerPipeline);c.end();
  assert.equal(e.events[0][1],descriptor);assert.equal(e.events[1][1],f.producerPipeline);
  assert.ok(e.events.some(row=>row[0]==='pipeline'&&row[1]===f.consumerPipeline));
  f.pair.select('canonical');
  assert.equal(f.pair.interceptEncoder(e.raw),e.proxy);
  const again=e.proxy.beginComputePass({label:'ordinary'});again.setPipeline(f.consumerPipeline);again.end();
  assert.deepEqual((await f.pair.receipt()).statistics,{suppressedProducer:0,swappedConsumer:0,actualProducer:1});
});

test('rejects source drift, missing candidate, unsupported role, auto layout and late source',async()=>{
  assert.throws(()=>createPrimarySkyViewRhiPair());
  const f=fixture();f.capture();
  assert.throws(()=>f.window.EnginePrimarySkyView.split(canonical+' drift'),/Distinct/);
  assert.throws(()=>f.pair.select('canonical'),/Prepared/);
  const module={};f.pair.module(module,{code:candidate});
  assert.throws(()=>f.pair.module(module,{code:canonical}),/identity drift/);
  assert.throws(()=>f.pair.pipeline({}, {layout:'auto',compute:{module,entryPoint:'directMain'}}),/explicit/);
  await f.pair.prepare(f.device);
  assert.throws(()=>f.pair.select('unknown'),/Invalid/);
  assert.throws(()=>f.window.EnginePrimarySkyView.split(canonical),/after preparation/);
  await assert.rejects(f.pair.prepare(f.device),/already/);
  const missing=fixture();await assert.rejects(missing.pair.prepare(missing.device),/candidate and producer/);
  assert.equal((await missing.pair.receipt()).state,'error');
});

test('shader errors and validation scope errors reject, preserve receipt and pop scope',async()=>{
  for(const setup of [{errors:[{type:'error',message:'bad shader',lineNum:2}]},
    {scopeError:{message:'invalid layout'}},{compileError:Error('driver failure')},
    {popError:Error('scope failure')},
    {compileError:Error('driver failure'),scopeError:{message:'invalid layout'}}]) {
    const f=fixture(setup);f.capture();await assert.rejects(f.pair.prepare(f.device));
    assert.equal(f.calls.filter(c=>c[0]==='pop').length,1);
    const receipt=await f.pair.receipt();assert.equal(receipt.state,'error');assert.ok(receipt.error);
    assert.ok(f.saved.some(s=>s.name==='primary-sky-view-pair-compilation.json'&&s.value.state==='error'));
    assert.throws(()=>f.pair.select('canonical'));
  }
});

test('restore only reinstates our own wrapper and is harmless when repeated',()=>{
  const f=fixture();assert.notEqual(f.window.EnginePrimarySkyView.split,f.original);
  f.pair.restore();assert.equal(f.window.EnginePrimarySkyView,f.originalAPI);f.pair.restore();
  const g=fixture(),replacement=Object.freeze({split(){}});g.window.EnginePrimarySkyView=replacement;
  g.pair.restore();assert.equal(g.window.EnginePrimarySkyView,replacement);
});

test('install clones the actual frozen API and restore preserves the original identity',async()=>{
  const f=fixture({frozenAPI:true});
  assert.ok(Object.isFrozen(f.originalAPI));
  assert.ok(Object.isFrozen(f.window.EnginePrimarySkyView));
  assert.notEqual(f.window.EnginePrimarySkyView,f.originalAPI);
  assert.equal(f.originalAPI.split,f.original);
  f.capture();await f.pair.prepare(f.device);
  assert.equal((await f.pair.receipt()).sources.canonical.sha256,sha(canonical));
  f.pair.restore();assert.equal(f.window.EnginePrimarySkyView,f.originalAPI);
  assert.equal(f.originalAPI.split,f.original);
});

test('suppression requires actual producer identity and exactly one explicit 1x1x1 dispatch',async()=>{
  const f=fixture();f.capture();await f.pair.prepare(f.device);f.pair.select('canonical');
  const e=f.encoder();
  const wrong=e.proxy.beginComputePass({label:'Primary sky view prepare unrelated'});
  assert.throws(()=>wrong.setPipeline({}),/exact captured producer/);
  assert.throws(()=>wrong.dispatchWorkgroups(1,1,1),/exactly one/);
  assert.throws(()=>wrong.end(),/Incomplete/);
  const pass=e.proxy.beginComputePass({label:'Primary sky view prepare 0'});
  pass.setPipeline(f.producerPipeline);
  assert.throws(()=>f.pair.select('candidate'),/between-frame/);
  assert.throws(()=>pass.dispatchWorkgroups(2,1,1),/exactly one/);
  assert.throws(()=>pass.dispatchWorkgroups(1,1),/exactly one/);
  assert.throws(()=>pass.dispatchWorkgroupsIndirect({},0),/forbidden/);
  pass.dispatchWorkgroups(1,1,1);
  assert.throws(()=>pass.dispatchWorkgroups(1,1,1),/exactly one/);
  pass.end();assert.throws(()=>pass.dispatchWorkgroups(1,1,1),/ended/);
  assert.equal(e.events.length,0);
  assert.equal((await f.pair.receipt()).statistics.suppressedProducer,1);
});

test('a producer-like label never inflates candidate actual-producer counts without pipeline provenance',async()=>{
  const f=fixture();f.capture();await f.pair.prepare(f.device);f.pair.select('candidate');
  const e=f.encoder(),pass=e.proxy.beginComputePass({label:'Primary sky view prepare unrelated'});
  pass.setPipeline({});pass.dispatchWorkgroups(2,2,1);pass.end();
  assert.equal((await f.pair.receipt()).statistics.actualProducer,0);
  const actual=e.proxy.beginComputePass({label:'Primary sky view prepare 0'});
  actual.setPipeline(f.producerPipeline);actual.setPipeline(f.producerPipeline);actual.dispatchWorkgroups(1,1,1);actual.end();
  assert.equal((await f.pair.receipt()).statistics.actualProducer,1);
});
