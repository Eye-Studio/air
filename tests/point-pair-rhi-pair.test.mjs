import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPointPairRhiPair} from '../tools/helpers/point-pair-rhi-pair.mjs';

const code='// pointPairReliefSource:v3-v4-parent1\nfn globalReliefField() -> f32 { return 1.0; }';
function fixture(options={}) {
  const saved=new Map(),compiled=[],buffers=[],passes=[],copies=[],submits=[],layouts=[],scopes={push:0,pop:0};let qa;
  const device={limits:{maxBindGroups:options.maxBindGroups??4},
    createPipelineLayout(d){if(options.layoutThrows)throw Error('layout failed');const value={d};layouts.push(value);return value;},
    pushErrorScope(){scopes.push++;},async popErrorScope(){scopes.pop++;if(options.popThrows)throw Error('pop failed');return options.validationError??null;},
    createShaderModule(d){if(options.moduleThrows)throw Error('module failed');const m={d,async getCompilationInfo(){return{messages:options.messages??[]};}};qa.module(m,d);return m;},
    async createComputePipelineAsync(d){if(options.pipelineGate)await options.pipelineGate;if(options.pipelineThrows)throw Error('pipeline failed');
      const p={d};compiled.push(p);qa.pipeline(p,d);return p;},
    createBuffer(d){const b={d,mapState:'unmapped',destroyed:0,unmapped:0,
      async mapAsync(){this.mapState='pending';if(options.mapThrows)throw Error('map failed');this.mapState='mapped';},
      getMappedRange(){if(options.rangeThrows)throw Error('range failed');return new Uint8Array(d.size).fill(17).buffer;},
      unmap(){this.unmapped++;this.mapState='unmapped';if(options.unmapThrows)throw Error('unmap failed');},destroy(){this.destroyed++;}};buffers.push(b);return b;},
    createCommandEncoder(){return{copyTextureToBuffer(...args){copies.push(args);if(options.copyThrows)throw Error('copy failed');},finish(){return'copy-command';}};},
    queue:{submit(commands){submits.push(commands);}},
    createTexture(){throw Error('No texture allocation allowed');},createBindGroup(){throw Error('No bind-group allocation allowed');},
  };
  qa=createPointPairRhiPair({save:async(name,value)=>{if(options.saveThrows===name)throw Error('save failed');saved.set(name,value);},
    transform:options.transform??(s=>s.replace('return 1.0;','return 2.0;')),entryPoints:options.entryPoints??null,
    extraGroup:options.extraGroup??null});
  const add=(entry='directMain',source=code,layout={entry},label='pro-'+entry)=>{
    const module={},moduleDescriptor={label:'original-module',code:source};qa.module(module,moduleDescriptor);
    const groupLayouts=[{entry,group:0},{entry,group:1}];
    const pipeline={entry,getBindGroupLayout(index){assert.strictEqual(this,pipeline);return groupLayouts[index];}},
      descriptor={label,layout,compute:{module,entryPoint:entry,constants:{SAMPLES:4}}};
    qa.pipeline(pipeline,descriptor);return{pipeline,descriptor,moduleDescriptor};
  };
  const encoder={beginComputePass(...args){const record={args,sets:[],groups:[],events:[],dispatches:0,ended:0};passes.push(record);
    return{setPipeline(...values){if(options.setThrows)throw Error('set failed');record.sets.push(values);record.events.push(['pipeline',...values]);return'pipeline-result';},
      setBindGroup(...values){if(options.bindThrows&&values[0]===2)throw Error('bind failed');record.groups.push(values);record.events.push(['group',...values]);return'group-result';},dispatchWorkgroups(...values){record.dispatches++;record.workgroups=values;return'dispatch-result';},
      end(){record.ended++;return'end-result';},get marker(){return'real-pass';}};},finish(){return'real-command';}};
  function atmosphere(pipeline,viewDescriptor) {
    const texture={format:'rgba16float',width:512,height:320,createView(){return{};}};qa.texture(texture);qa.texture(texture);
    const view=texture.createView(viewDescriptor),group={},entries=[{binding:5,resource:view}];qa.group(group,{entries});
    entries[0].resource={wrong:true};
    const p=qa.interceptEncoder(encoder).beginComputePass({label:'pro-atmosphere'});if(pipeline)p.setPipeline(pipeline);
    p.setBindGroup(1,group,new Uint32Array([4]),0,1);p.end();return texture;
  }
  return{qa,device,add,encoder,atmosphere,saved,compiled,buffers,passes,copies,submits,scopes,layouts};
}

test('explicit layouts/constants remain identical, canonical is default, unrelated/qa pipelines retain identity',async()=>{
  const f=fixture(),a=f.add(),b=f.add('atmosphereMain'),other=f.add('other','fn other() {}'),ignored=f.add('qa',code,{},'qa-skip');
  a.descriptor.compute.constants.SAMPLES=99;a.moduleDescriptor.code='mutated caller descriptor';
  const encoder=f.qa.interceptEncoder(f.encoder),boot=encoder.beginComputePass({label:'boot'});boot.setPipeline(a.pipeline);boot.end();
  assert.throws(()=>f.qa.selectFrameVariant('candidate'),/preparation/);await f.qa.prepare(f.device);
  assert.equal(f.compiled.length,2);assert.equal(f.buffers.length,0);assert.equal(f.scopes.push,2);assert.equal(f.scopes.pop,2);
  for(const [i,r]of [a,b].entries()){assert.strictEqual(f.compiled[i].d.layout,r.descriptor.layout);assert.deepEqual(f.compiled[i].d.compute.constants,{SAMPLES:4});
    assert.match(f.compiled[i].d.compute.module.d.code,/return 2.0/);assert.equal(f.compiled[i].d.compute.entryPoint,r.descriptor.compute.entryPoint);}
  for(const role of ['canonical','candidate']){
    f.qa.selectFrameVariant(role);const p=encoder.beginComputePass({label:'transport'});assert.equal(p.marker,'real-pass');
    assert.equal(p.setPipeline(a.pipeline,'extra'),'pipeline-result');p.setPipeline(b.pipeline);p.setPipeline(other.pipeline);p.setPipeline(ignored.pipeline);
    assert.equal(p.dispatchWorkgroups(2,3),'dispatch-result');assert.equal(p.end(),'end-result');
  }
  assert.deepEqual(f.passes[1].sets.map(v=>v[0]),[a.pipeline,b.pipeline,other.pipeline,ignored.pipeline]);
  assert.deepEqual(f.passes[2].sets.map(v=>v[0]),[...f.compiled,other.pipeline,ignored.pipeline]);
  assert.equal(f.passes[2].sets[0][1],'extra');assert.equal(encoder.finish(),'real-command');
  const report=await f.qa.snapshot();assert.deepEqual(report.pipelines.map(p=>p.setCounts),[{canonical:2,candidate:1},{canonical:1,candidate:1}]);
  assert.equal(report.defaultActivated,false);assert.equal(f.saved.get('point-pair-pipelines.json').pipelines.length,2);
  for(const row of report.pipelines){assert.equal(row.candidateSha256,createHash('sha256').update(f.saved.get(row.candidateFile)).digest('hex'));
    assert.ok(Object.values(row.apiWallMs).every(Number.isFinite));}
  const count=f.saved.size;report.pipelines[0].setCounts.canonical=999;await f.qa.snapshot();assert.equal(f.saved.size,count);
  assert.equal(f.qa.getReport().pipelines[0].setCounts.canonical,2);
});

test('auto/missing layouts and no-op transforms reject without candidate activation or allocations',async()=>{
  for(const layout of ['auto',null]){const f=fixture();f.add('directMain',code,layout);await assert.rejects(f.qa.prepare(f.device),/explicit layout/);
    assert.equal(f.compiled.length,0);assert.equal(f.buffers.length,0);assert.equal(f.qa.getStatus().state,'error');}
  const missing=fixture(),module={};missing.qa.module(module,{code});
  missing.qa.pipeline({},{compute:{module,entryPoint:'directMain'}});
  await assert.rejects(missing.qa.prepare(missing.device),/explicit layout/);assert.equal(missing.compiled.length,0);
  const f=fixture({transform:s=>s});f.add();await assert.rejects(f.qa.prepare(f.device),/changed WGSL/);
  await assert.rejects(f.qa.prepare(f.device),/already attempted/);assert.throws(()=>f.qa.selectFrameVariant('candidate'));
});

test('new affected pipelines reject during and after preparation, with no partial candidates usable',async()=>{
  let resume;const gate=new Promise(resolve=>{resume=resolve;}),f=fixture({pipelineGate:gate});f.add();
  const pending=f.qa.prepare(f.device);await new Promise(resolve=>setImmediate(resolve));
  assert.throws(()=>f.add('late'),/after preparation began/);resume();await assert.rejects(pending,/after preparation began/);
  assert.throws(()=>f.qa.selectFrameVariant('candidate'));assert.equal(f.qa.getStatus().state,'error');
  const ready=fixture();ready.add();await ready.qa.prepare(ready.device);ready.add('other','fn main() {}');
  assert.throws(()=>ready.add('late'),/after preparation began/);
});

test('diagnostic/driver/error-scope failures propagate and drain each existing scope exactly once',async()=>{
  for(const options of [{messages:[{type:'error',message:'bad shader'}]},{pipelineThrows:true},{moduleThrows:true},
    {validationError:{message:'bad layout'}},{pipelineThrows:true,popThrows:true}]){
    const f=fixture(options);f.add();await assert.rejects(f.qa.prepare(f.device));
    assert.equal(f.scopes.push,1);assert.equal(f.scopes.pop,1);assert.equal(f.qa.getStatus().state,'error');
    assert.throws(()=>f.qa.selectFrameVariant('candidate'));assert.equal(f.buffers.length,0);
    if(options.popThrows)assert.match(f.qa.getStatus().error,/pipeline failed.*pop failed/);
  }
});

test('pass role is stable, midpass changes reject, and failed set calls are not counted',async()=>{
  const f=fixture(),a=f.add();await f.qa.prepare(f.device);const p=f.qa.interceptEncoder(f.encoder).beginComputePass({});
  assert.throws(()=>f.qa.selectFrameVariant('candidate'),/open pass/);p.setPipeline(a.pipeline);p.end();
  assert.deepEqual(f.qa.getReport().pipelines[0].setCounts,{canonical:1,candidate:0});
  const bad=fixture({setThrows:true}),b=bad.add();await bad.qa.prepare(bad.device);
  const pass=bad.qa.interceptEncoder(bad.encoder).beginComputePass({});assert.throws(()=>pass.setPipeline(b.pipeline),/set failed/);pass.end();
  assert.deepEqual(bad.qa.getReport().pipelines[0].setCounts,{canonical:0,candidate:0});
});

test('captures actual atmosphere view/texture with one readback and always unmaps/destroys it',async()=>{
  const previous={GPUBufferUsage:globalThis.GPUBufferUsage,GPUMapMode:globalThis.GPUMapMode};
  Object.assign(globalThis,{GPUBufferUsage:{MAP_READ:1,COPY_DST:2},GPUMapMode:{READ:1}});
  try{const f=fixture(),a=f.add();await f.qa.prepare(f.device);await assert.rejects(f.qa.capture('missing'));
    const texture=f.atmosphere(a.pipeline),r=await f.qa.capture('canonical-frame');
    assert.equal(r.variant,'canonical');assert.equal(r.bytes,4096*320);assert.equal(f.saved.get('canonical-frame.hdr.bin').length,r.bytes);
    assert.equal(f.buffers.length,1);assert.equal(f.buffers[0].destroyed,1);assert.equal(f.buffers[0].unmapped,1);
    assert.strictEqual(f.copies[0][0].texture,texture);assert.deepEqual(f.copies[0][1],{buffer:f.buffers[0],bytesPerRow:4096});
    assert.deepEqual(f.copies[0][2],[512,320]);assert.equal(f.submits.length,1);
    f.qa.selectFrameVariant('candidate');await assert.rejects(f.qa.capture('stale'),/no current/);
    f.atmosphere(a.pipeline);assert.equal((await f.qa.capture('candidate-frame')).variant,'candidate');
    assert.equal((await f.qa.snapshot()).captures.length,2);
  }finally{Object.assign(globalThis,previous);}
});

test('capture failure cleanup covers copy/map/range/save/unmap and propagates all errors',async()=>{
  const previous={GPUBufferUsage:globalThis.GPUBufferUsage,GPUMapMode:globalThis.GPUMapMode};
  Object.assign(globalThis,{GPUBufferUsage:{MAP_READ:1,COPY_DST:2},GPUMapMode:{READ:1}});
  try{for(const options of [{copyThrows:true},{mapThrows:true},{rangeThrows:true},{saveThrows:'frame.hdr.bin'},
    {unmapThrows:true},{mapThrows:true,unmapThrows:true}]){
    const f=fixture(options),a=f.add();await f.qa.prepare(f.device);f.atmosphere(a.pipeline);
    await assert.rejects(f.qa.capture('frame'));assert.equal(f.buffers.length,1);assert.equal(f.buffers[0].destroyed,1);
    assert.equal(f.scopes.push,f.scopes.pop);assert.equal(f.qa.getStatus().state,'error');
    if(options.mapThrows&&options.unmapThrows)assert.match(f.qa.getStatus().error,/map failed.*unmap failed/);
  }}finally{Object.assign(globalThis,previous);}
});

test('capture rejects nonmatching view subresources rather than copying the wrong base texture',async()=>{
  const f=fixture(),a=f.add();await f.qa.prepare(f.device);f.atmosphere(a.pipeline,{baseMipLevel:1});
  await assert.rejects(f.qa.capture('mip'));assert.equal(f.buffers.length,0);
});

test('atmosphere selection compiles only selected pipelines and preserves unrelated objects',async()=>{
  const entries=['atmosphereMain'],f=fixture({entryPoints:entries});entries[0]='directMain';entries.push('specularMain');
  const direct=f.add(),atmosphere=f.add('atmosphereMain'),specular=f.add('specularMain');
  await f.qa.prepare(f.device);assert.equal(f.compiled.length,1);
  assert.equal(f.compiled[0].d.compute.entryPoint,'atmosphereMain');
  f.qa.selectFrameVariant('candidate');
  const pass=f.qa.interceptEncoder(f.encoder).beginComputePass({label:'transport'});
  pass.setPipeline(direct.pipeline);pass.setPipeline(atmosphere.pipeline);pass.setPipeline(specular.pipeline);pass.end();
  assert.deepEqual(f.passes[0].sets.map(row=>row[0]),[direct.pipeline,f.compiled[0],specular.pipeline]);
  // Nonselected affected-looking stages may appear later without becoming candidates.
  f.add('lateDirect');assert.equal(f.qa.getStatus().affectedPipelines,1);
  const report=await f.qa.snapshot();assert.deepEqual(report.selectedEntryPoints,['atmosphereMain']);
  assert.deepEqual(f.saved.get('point-pair-pipelines.json').selectedEntryPoints,['atmosphereMain']);
  report.selectedEntryPoints[0]='changed';assert.deepEqual(f.qa.getReport().selectedEntryPoints,['atmosphereMain']);
  assert.deepEqual(report.pipelines[0].setCounts,{canonical:0,candidate:1});
});

test('selection admission rejects malformed lists and missing selected pipeline',async()=>{
  for(const entryPoints of [[],Array(1),{},'atmosphereMain',[''],[null],['directMain'],['atmosphereMain','atmosphereMain'],
    ['atmosphereMain','specularMain']])
    assert.throws(()=>createPointPairRhiPair({save:async()=>{},transform:s=>s,entryPoints}));
  const missing=fixture({entryPoints:['atmosphereMain']});missing.add();
  await assert.rejects(missing.qa.prepare(missing.device),/Selected point-pair pipeline missing/);
  assert.equal(missing.compiled.length,0);assert.equal(missing.qa.getStatus().state,'error');
  const legacy=fixture();legacy.add();await legacy.qa.prepare(legacy.device);
  for(const value of [legacy.qa.getReport(),legacy.qa.getStatus(),legacy.saved.get('point-pair-pipelines.json')])
    assert.equal(Object.hasOwn(value,'selectedEntryPoints'),false);
});

test('extra group prepares once, preserves canonical group handles and binds only affected candidates',async()=>{
  let calls=0,destroyed=0;
  const layout={destroy(){destroyed++;}},group={destroy(){destroyed++;}},returned={index:2,layout,group};
  const f=fixture({entryPoints:['atmosphereMain'],extraGroup:async device=>{
    calls++;assert.strictEqual(device,f.device);await Promise.resolve();return returned;
  }});
  const a=f.add('atmosphereMain'),b=f.add('atmosphereMain'),other=f.add('directMain');
  const originalLayouts=[a.descriptor.layout,b.descriptor.layout];
  await f.qa.prepare(f.device);
  assert.equal(calls,1);assert.equal(f.layouts.length,2);
  for(const [i,record]of [a,b].entries()){
    assert.strictEqual(record.descriptor.layout,originalLayouts[i]);
    const d=f.compiled[i].d;
    assert.strictEqual(d.layout,f.layouts[i]);
    assert.strictEqual(d.layout.d.bindGroupLayouts[0],record.pipeline.getBindGroupLayout(0));
    assert.strictEqual(d.layout.d.bindGroupLayouts[1],record.pipeline.getBindGroupLayout(1));
    assert.strictEqual(d.layout.d.bindGroupLayouts[2],layout);
    assert.equal(d.compute.module.d.label,`qa-point-pair-${i}`);
    assert.deepEqual(d.compute.constants,{SAMPLES:4});
  }
  returned.index=7;returned.layout={late:true};returned.group={late:true};
  const encoder=f.qa.interceptEncoder(f.encoder);
  for(const role of['canonical','candidate']){
    f.qa.selectFrameVariant(role);const pass=encoder.beginComputePass({label:'test'});
    pass.setPipeline(a.pipeline);pass.setPipeline(other.pipeline);pass.setPipeline(b.pipeline);
    assert.throws(()=>f.qa.selectFrameVariant('canonical'),/open pass/);pass.end();
  }
  assert.deepEqual(f.passes[0].groups,[]);
  assert.deepEqual(f.passes[1].groups,[[2,group],[2,group]]);
  assert.deepEqual(f.passes[1].events,[['pipeline',f.compiled[0]],['group',2,group],
    ['pipeline',other.pipeline],['pipeline',f.compiled[1]],['group',2,group]]);
  const report=f.qa.getReport(),manifest=f.saved.get('point-pair-pipelines.json');
  assert.equal(report.extraGroupIndex,2);assert.equal(manifest.extraGroupIndex,2);
  for(const row of report.pipelines){assert.equal(row.layout,'explicit-shared-plus-qa-group2');assert.equal(row.extraGroupIndex,2);}
  assert.equal(destroyed,0);assert.equal(f.buffers.length,0);
  await assert.rejects(f.qa.prepare(f.device),/already attempted/);assert.equal(calls,1);
});

test('extra group admission rejects wrong selection, capability, source group2 and malformed callback results',async()=>{
  for(const options of [{extraGroup:{}},{extraGroup:()=>({})},{entryPoints:null,extraGroup:()=>({})}])
    assert.throws(()=>createPointPairRhiPair({save:async()=>{},transform:s=>s,...options}));
  for(const value of [null,[],{index:1,layout:{},group:{}},{index:2,layout:null,group:{}},
    {index:2,layout:{},group:null},{index:2,layout:[],group:{}},{index:2,layout:{},group:()=>{}}]){
    let calls=0;const f=fixture({entryPoints:['atmosphereMain'],extraGroup:()=>{calls++;return value;}});f.add('atmosphereMain');
    await assert.rejects(f.qa.prepare(f.device));assert.equal(calls,1);assert.equal(f.compiled.length,0);
    assert.equal(f.qa.getStatus().state,'error');assert.equal(f.scopes.push,f.scopes.pop);
  }
  for(const missing of [false,true]){
    let calls=0;const f=fixture({entryPoints:['atmosphereMain'],maxBindGroups:2,extraGroup:()=>{calls++;return{index:2,layout:{},group:{}};}});
    if(missing)delete f.device.limits;
    f.add('atmosphereMain');await assert.rejects(f.qa.prepare(f.device),/maxBindGroups/);
    assert.equal(calls,0);assert.equal(f.compiled.length,0);
  }
  for(const suffix of ['\n@group(2) @binding(0) var t:texture_2d<f32>;',
    '\n@group(2u) @binding(9) var t:texture_2d<f32>;', '\n@group(1+1) @binding(0) var t:texture_2d<f32>;']){
    let calls=0;const f=fixture({entryPoints:['atmosphereMain'],extraGroup:()=>{calls++;return{index:2,layout:{},group:{}};}});
    f.add('atmosphereMain',code+suffix);await assert.rejects(f.qa.prepare(f.device),/canonical literal groups/);assert.equal(calls,0);
  }
  const comments=fixture({entryPoints:['atmosphereMain'],extraGroup:()=>({index:2,layout:{},group:{}})});
  comments.add('atmosphereMain',code+'\n/* @group(2) /* nested */ */\n// @group(2)');await comments.qa.prepare(comments.device);
  assert.equal(comments.compiled.length,1);
});

test('extra callback/layout/bind failures stay explicit without retries or destroying borrowed objects',async()=>{
  const failure=Error('callback failed');let calls=0,destroyed=0;
  const extra=()=>{calls++;return{index:2,layout:{destroy(){destroyed++;}},group:{destroy(){destroyed++;}}};};
  const callback=fixture({entryPoints:['atmosphereMain'],extraGroup:()=>{calls++;throw failure;}});callback.add('atmosphereMain');
  await assert.rejects(callback.qa.prepare(callback.device),e=>e===failure);assert.equal(calls,1);
  assert.equal(callback.scopes.push,callback.scopes.pop);assert.equal(callback.qa.getStatus().state,'error');
  const layout=fixture({entryPoints:['atmosphereMain'],extraGroup:extra,layoutThrows:true});layout.add('atmosphereMain');
  await assert.rejects(layout.qa.prepare(layout.device),/layout failed/);assert.equal(layout.compiled.length,0);
  const bind=fixture({entryPoints:['atmosphereMain'],extraGroup:extra,bindThrows:true}),a=bind.add('atmosphereMain');
  await bind.qa.prepare(bind.device);bind.qa.selectFrameVariant('candidate');
  const pass=bind.qa.interceptEncoder(bind.encoder).beginComputePass({});
  assert.throws(()=>pass.setPipeline(a.pipeline),/bind failed/);pass.end();
  assert.equal(bind.qa.getStatus().state,'error');assert.equal(bind.qa.getReport().pipelines[0].setCounts.candidate,0);
  assert.equal(destroyed,0);
});

test('null extra group preserves legacy layout metadata and creates no new pipeline layouts',async()=>{
  const f=fixture();const a=f.add();await f.qa.prepare(f.device);
  assert.equal(f.layouts.length,0);assert.strictEqual(f.compiled[0].d.layout,a.descriptor.layout);
  for(const object of[f.qa.getReport(),f.qa.getStatus(),f.saved.get('point-pair-pipelines.json'),f.qa.getReport().pipelines[0]])
    assert.equal(Object.hasOwn(object,'extraGroupIndex'),false);
  assert.equal(f.qa.getReport().pipelines[0].layout,'explicit-shared');
});
