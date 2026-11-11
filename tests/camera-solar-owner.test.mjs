import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const pipelines=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
const rhi=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const targets=readFileSync(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
function actualFunction(source,name) {
  const match=new RegExp(`^([ \\t]*)function ${name}\\(`,'m').exec(source);assert.ok(match,name);
  const start=match.index,end=source.indexOf('\n'+match[1]+'}',start);
  assert.ok(end>start,name+' closing delimiter');return source.slice(start,end+match[1].length+2);
}
const guardStart=pipelines.indexOf('    const requireBankOpen = bank => {');
assert.ok(guardStart>=0);
const bankGuard=pipelines.slice(guardStart,pipelines.indexOf('\n    };',guardStart)+7);
const layoutStart=pipelines.indexOf('    const sceneLayoutDescriptor = {');
const layout=pipelines.slice(layoutStart,pipelines.indexOf('\n    };',layoutStart)+7);

function bank(name='A') {
  const buffer=(binding,type='read-only-storage')=>({binding,visibility:4,buffer:{type}});
  return {name,paused:false,pipelines:{directPrepare:{}},cameraSolar:{
    program:{bindGroups:[{entries:[buffer(0,'uniform'),buffer(16),buffer(18)]},{entries:[]},{entries:[]},
      {entries:[{...buffer(0,'storage'),buffer:{type:'storage',minBindingSize:16}}]}],
      demand:{bindGroups:[{entries:[buffer(0,'uniform')]},{entries:[{binding:0,visibility:4,
        storageTexture:{access:'read-only',format:'rgba32float',viewDimension:'2d'}}]},{entries:[]},
      {entries:[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:16}}]}]}},
    pipeline:{name,kind:'producer',getBindGroupLayout:index=>({bank:name,index})},
    demandPipeline:{name,kind:'demand',getBindGroupLayout:index=>({bank:name,index})},groups:new WeakMap(),
  }};
}
function fixture(enabled=true) {
  const events=[],created=[],writes=[],passes=[];
  const device={
    createBindGroup(descriptor){const group={descriptor,id:created.length};created.push(group);events.push({type:'group',group});return group;},
    queue:{writeBuffer(buffer,offset,data){const write={type:'zero',buffer,offset,data:Array.from(data),bytes:data.byteLength};writes.push(write);events.push(write);
      if(buffer.data instanceof Float32Array)buffer.data.set(data,offset/4);}},
  };
  const sceneBuffers=Object.fromEntries(['globalRelief','sphere','box','character','lineLight','terrain','water'].map(name=>[name+'Buffer',{name}]));
  const sceneTextures=Object.fromEntries(['sampler','groundTextureView','nightTextureView','terrainTextureView','characterColorView',
    'characterNormalView','characterMetallicView','characterRoughnessView','labFloorView','labWallView','labCeilingView'].map(name=>[name,{name}]));
  const context={device,sceneBuffers,sceneTextures,cameraSolarMetadata:enabled,computeStage:4,
    cameraSolarResources:new WeakMap(),initialBank:bank(),signal:undefined};
  const source=`let activeBank=initialBank;let compilationStopped=false;
${actualFunction(pipelines,'sceneBindGroupLayoutEntries')}
${layout}
const sceneBindGroupLayout={entries:sceneLayoutDescriptor.entries};
${bankGuard}
${actualFunction(pipelines,'createSceneBindGroup')}
${actualFunction(pipelines,'encodeCameraSolar')}
globalThis.api={createSceneBindGroup,encodeCameraSolar,layout:sceneLayoutDescriptor,
  selectBank(value){activeBank=value;},stop(){compilationStopped=true;}};`;
  vm.runInNewContext(source,context);
  const encoder={beginComputePass(descriptor){
    const pass={descriptor,groups:[],ended:0};passes.push(pass);events.push({type:'pass',pass});
    return {setPipeline(value){pass.pipeline=value;},setBindGroup(index,value){pass.groups[index]=value;},
      dispatchWorkgroups(...value){pass.dispatch=value;},end(){pass.ended++;}};
  }};
  const hit0={name:'current-hit0'};
  return {...context,api:context.api,created,writes,passes,events,encoder,hit0,
    encode:(scene,hit=hit0,width=512,height=320,eligible=true)=>context.api.encodeCameraSolar(encoder,scene,hit,width,height,eligible)};
}
const bindings=group=>new Map(Array.from(group.descriptor.entries,entry=>[entry.binding,entry.resource.buffer]));

test('default-off encode does no GPU work and omits binding20',()=>{
  const f=fixture(false);assert.equal(f.api.encodeCameraSolar(undefined,{}),false);
  assert.deepEqual(f.events,[]);assert.equal(f.api.layout.entries.some(e=>e.binding===20),false);
  const group=f.api.createSceneBindGroup({name:'frame'});
  assert.equal(bindings(group).has(20),false);assert.equal(f.writes.length,0);assert.equal(f.passes.length,0);
});
test('cost-ineligible view clears16B and does no group allocation or GPU encoding, even without hit/dimensions',()=>{
  const f=fixture(),metadata={data:new Float32Array([123,1,0,1])},scene=f.api.createSceneBindGroup({},undefined,metadata);
  const count=f.created.length;f.events.length=0;
  assert.equal(f.encode(scene,null,NaN,0,false),false);
  assert.equal(f.created.length,count);assert.equal(f.passes.length,0);assert.equal(f.initialBank.cameraSolar.groups.has(scene),false);
  assert.equal(f.writes.length,1);assert.strictEqual(f.writes[0].buffer,metadata);assert.deepEqual(Array.from(metadata.data),[0,0,0,0]);
  assert.deepEqual(f.events.map(event=>event.type),['zero']);
});
test('eligibility boolean guard and closed banks reject before any metadata write',()=>{
  const compatible=fixture(),compatibleScene=compatible.api.createSceneBindGroup({},undefined,{});
  assert.equal(compatible.api.encodeCameraSolar(compatible.encoder,compatibleScene,compatible.hit0,512,320),true,'Omitted eligibility retains default=true');
  assert.equal(compatible.passes.length,2);
  for(const eligible of [null,0,1,'false',{},[]]) {
    const f=fixture(),scene=f.api.createSceneBindGroup({},undefined,{});f.events.length=0;
    assert.throws(()=>f.encode(scene,f.hit0,512,320,eligible),/eligibility must be boolean/);
    assert.deepEqual(f.events,[]);assert.equal(f.writes.length,0);
  }
  for(const paused of [false,true]) {
    const f=fixture(),scene=f.api.createSceneBindGroup({},undefined,{});f.events.length=0;
    if(paused){const next=bank();next.paused=true;f.api.selectBank(next);}else f.api.stop();
    assert.throws(()=>f.encode(scene,null,NaN,0,false),/disposed|deferred/);
    assert.deepEqual(f.events,[]);assert.equal(f.writes.length,0);
  }
});
test('same metadata buffer returns from cost-off to eligible demand/producer without stale validity',()=>{
  const f=fixture(),metadata={data:new Float32Array([77,0,0,1])},frame={},scene=f.api.createSceneBindGroup(frame,undefined,metadata);
  assert.equal(f.encode(scene,null,0,0,false),false);assert.equal(metadata.data[3],0);
  assert.equal(f.encode(scene),true);assert.equal(f.passes.length,2);
  assert.strictEqual(bindings(f.passes[0].groups[3]).get(0),metadata);assert.strictEqual(bindings(f.passes[1].groups[3]).get(0),metadata);
  assert.strictEqual(bindings(f.passes[0].groups[0]).get(0),frame);
  const count=f.created.length;metadata.data.set([-1,0,0,1]);
  assert.equal(f.encode(scene,null,0,0,false),false);assert.equal(metadata.data[3],0);assert.equal(f.passes.length,2);
  assert.equal(f.encode(scene),true);assert.equal(f.created.length,count);assert.equal(f.passes.length,4);
  assert.equal(f.writes.length,4);assert.ok(f.writes.every(write=>write.buffer===metadata&&write.data.every(v=>v===0)));
});
test('per-view metadata is required and declared as separate16B uniform, without FrameUBO aliases',()=>{
  const f=fixture(),frame={name:'FrameUBO'},metadata={name:'metadata'};
  assert.throws(()=>f.api.createSceneBindGroup(frame),/Per-view/);assert.equal(f.created.length,0);
  const group=f.api.createSceneBindGroup(frame,undefined,metadata),map=bindings(group);
  assert.strictEqual(map.get(0),frame);assert.strictEqual(map.get(20),metadata);assert.notStrictEqual(map.get(0),map.get(20));
  assert.deepEqual(structuredClone(f.api.layout.entries.find(e=>e.binding===20)),{binding:20,visibility:4,buffer:{type:'uniform',minBindingSize:16}});
  f.encode(group);assert.equal(f.writes.length,1);assert.strictEqual(f.writes[0].buffer,metadata);
  assert.ok(f.writes.every(w=>w.buffer!==frame&&w.offset===0&&w.bytes===16));
});
for(const alias of ['FrameUBO','terrain','relief'])test('metadata rejects '+alias+' alias before any GPU mutation',()=>{
  const f=fixture(),frame={},relief={};
  const metadata=alias==='FrameUBO'?frame:alias==='terrain'?f.sceneBuffers.terrainBuffer:relief;
  assert.throws(()=>f.api.createSceneBindGroup(frame,relief,metadata),'Metadata cannot alias '+alias);
  assert.equal(f.created.length,0);assert.equal(f.writes.length,0);assert.equal(f.passes.length,0);assert.deepEqual(f.events,[]);
  if(alias==='relief') {
    assert.throws(()=>f.api.createSceneBindGroup(frame,undefined,f.sceneBuffers.globalReliefBuffer),'Default relief buffer must also be protected');
    assert.deepEqual(f.events,[]);
  }
});
test('zero then demand then producer use exact current scene/hit/output resources once per view encode',()=>{
  const f=fixture(),frame={},metadata={},relief={};
  const scene=f.api.createSceneBindGroup(frame,relief,metadata);f.events.length=0;
  assert.equal(f.encode(scene),true);
  assert.equal(f.events[0].type,'zero');assert.deepEqual(f.events[0].data,[0,0,0,0]);
  assert.equal(f.passes.length,2);const [demand,pass]=f.passes;
  assert.equal(demand.descriptor.label,'camera-solar-demand');assert.equal(pass.descriptor.label,'camera-solar-metadata');
  assert.equal(demand.pipeline.kind,'demand');assert.equal(pass.pipeline.kind,'producer');
  assert.deepEqual(demand.dispatch,[64,40]);assert.equal(demand.ended,1);assert.deepEqual(pass.dispatch,[1]);assert.equal(pass.ended,1);
  assert.deepEqual(Array.from(bindings(demand.groups[0]).keys()),[0]);assert.strictEqual(bindings(demand.groups[0]).get(0),frame);
  assert.strictEqual(demand.groups[1].descriptor.entries[0].resource,f.hit0);
  assert.equal(demand.groups[2].descriptor.entries.length,0);assert.strictEqual(bindings(demand.groups[3]).get(0),metadata);
  assert.deepEqual(Array.from(bindings(pass.groups[0]).keys()),[0,16,18]);
  assert.strictEqual(bindings(pass.groups[0]).get(0),frame);assert.strictEqual(bindings(pass.groups[0]).get(16),f.sceneBuffers.terrainBuffer);
  assert.strictEqual(bindings(pass.groups[0]).get(18),relief);
  assert.equal(pass.groups[1].descriptor.entries.length,0);assert.equal(pass.groups[2].descriptor.entries.length,0);
  assert.strictEqual(bindings(pass.groups[3]).get(0),metadata);
});
test('viewA/B keep distinct metadata and groups; same bank/generation reuses groups but recomputes every view',()=>{
  const f=fixture(),frameA={},frameB={},metaA={},metaB={};
  const a=f.api.createSceneBindGroup(frameA,undefined,metaA),b=f.api.createSceneBindGroup(frameB,undefined,metaB);
  const hitA={},hitB={};f.encode(a,hitA);f.encode(b,hitB);
  const count=f.created.length;
  f.encode(a,hitA);assert.equal(f.created.length,count);
  assert.equal(f.passes.length,6);[metaA,metaB,metaA].forEach((buffer,i)=>assert.strictEqual(f.writes[i].buffer,buffer));
  assert.notStrictEqual(f.passes[1].groups[3],f.passes[3].groups[3]);
  assert.strictEqual(bindings(f.passes[1].groups[3]).get(0),metaA);assert.strictEqual(bindings(f.passes[3].groups[3]).get(0),metaB);
  assert.strictEqual(f.passes[1].groups[3],f.passes[5].groups[3]);assert.strictEqual(f.passes[0].groups[1],f.passes[4].groups[1]);
  assert.strictEqual(bindings(f.passes[1].groups[0]).get(0),frameA);assert.strictEqual(bindings(f.passes[3].groups[0]).get(0),frameB);
  assert.strictEqual(f.passes[0].groups[1].descriptor.entries[0].resource,hitA);assert.strictEqual(f.passes[2].groups[1].descriptor.entries[0].resource,hitB);
  assert.ok(f.writes.every(w=>w.buffer!==frameA&&w.buffer!==frameB));
});
test('hit0 replacement rebuilds both sets; camera/eye updates keep live UBO handles and clear demand again',()=>{
  const f=fixture(),frame={eye:0,revision:1},metadata={},scene=f.api.createSceneBindGroup(frame,undefined,metadata),newHit={};
  f.encode(scene);const first=f.initialBank.cameraSolar.groups.get(scene),count=f.created.length;
  frame.eye=17;frame.revision=2;f.encode(scene,f.hit0,13,9);
  assert.strictEqual(f.initialBank.cameraSolar.groups.get(scene),first);assert.equal(f.created.length,count);
  assert.deepEqual(f.passes[2].dispatch,[2,2]);assert.strictEqual(bindings(f.passes[2].groups[0]).get(0),frame);
  assert.equal(bindings(f.passes[3].groups[0]).get(0).revision,2);
  f.encode(scene,newHit,13,9);const second=f.initialBank.cameraSolar.groups.get(scene);
  assert.notStrictEqual(second,first);assert.strictEqual(second.hit0,newHit);assert.equal(f.created.length,count+8);
  assert.notStrictEqual(first.producerGroups[0],second.producerGroups[0]);assert.notStrictEqual(first.demandGroups[1],second.demandGroups[1]);
  assert.strictEqual(second.demandGroups[1].descriptor.entries[0].resource,newHit);
  assert.equal(f.writes.length,3);assert.ok(f.writes.every(w=>w.buffer===metadata&&w.data.every(v=>v===0)));
});
test('invalid hit0/dimensions reject after clearing metadata but before groups or dispatch',()=>{
  for(const [hit,width,height]of [[null,512,320],[{},0,1],[{},-1,1],[{},1.5,1],[{},NaN,1],[{},Infinity,1],
    [{},32769,1],[{},Number.MAX_SAFE_INTEGER+1,1],[{},1,0],[{},1,1.5]]) {
    const f=fixture(),metadata={},scene=f.api.createSceneBindGroup({},undefined,metadata),count=f.created.length;
    assert.throws(()=>f.encode(scene,hit,width,height),/bounded dimensions/);
    assert.equal(f.created.length,count);assert.equal(f.passes.length,0);assert.equal(f.writes.length,1);
    assert.strictEqual(f.writes[0].buffer,metadata);assert.deepEqual(f.writes[0].data,[0,0,0,0]);
  }
});
test('extracted frame-targets direct branch forwards exact eligibility and retains Trace/Direct ordering',()=>{
  const start=targets.indexOf("          if (passId === 'direct') {"),end=targets.indexOf('\n          }',start);
  assert.ok(start>=0&&end>start);const branch=targets.slice(start,end+12);
  for(const eligible of [true,false]) {
  const f=fixture(),scene=f.api.createSceneBindGroup({},undefined,{}),hit={},forwarded=[];f.events.length=0;
  const transport={encode(){f.events.push({type:'direct'});}};
  const context={passOrder:['trace','direct'],proPipelines:{encodeCameraSolar(...args){forwarded.push(args[5]);return f.api.encodeCameraSolar(...args);},createDirectTransportResources:()=>transport},
    encoder:f.encoder,sceneBindGroup:scene,state:{gbufHit0View:hit},viewWidth:13,viewHeight:9,targetWidth:512,targetHeight:320,
    currentViewSlot:1,proBufferBindGroups:{direct:{}},proPassOptions:{cameraSolarEligible:eligible},events:f.events};
  vm.runInNewContext(`let directTransport;for(const passId of passOrder){${branch}\nif(passId==='trace')events.push({type:'trace'});}`,context);
  assert.deepEqual(f.events.filter(e=>e.type!=='group').map(e=>e.type==='pass'?e.pass.descriptor.label:e.type),
    eligible?['trace','zero','camera-solar-demand','camera-solar-metadata','direct']:['trace','zero','direct']);
  assert.deepEqual(forwarded,[eligible]);
  if(eligible)assert.strictEqual(f.passes[0].groups[1].descriptor.entries[0].resource,hit);
  else {assert.equal(f.created.length,1);assert.equal(f.passes.length,0);}
  }
});
test('unready banks clear the valid flag, dispatch nothing and never borrow a fallback producer',()=>{
  for(const unready of [{pipelines:{},cameraSolar:undefined},{pipelines:{},cameraSolar:bank().cameraSolar},
    {pipelines:{directPrepare:{}},cameraSolar:undefined}]) {
    const f=fixture(),metadata={},scene=f.api.createSceneBindGroup({},undefined,metadata),count=f.created.length;
    f.api.selectBank(unready);assert.equal(f.encode(scene),false);
    assert.equal(f.writes.length,1);assert.strictEqual(f.writes[0].buffer,metadata);assert.deepEqual(f.writes[0].data,[0,0,0,0]);
    assert.equal(f.passes.length,0);assert.equal(f.created.length,count);
  }
});
test('bank switch rebuilds producer groups; old scene groups retain original relief and metadata',()=>{
  const f=fixture(),oldRelief={},newRelief={},metadata={},oldScene=f.api.createSceneBindGroup({},oldRelief,metadata);
  f.encode(oldScene);const first=f.passes[1].groups;
  f.sceneBuffers.globalReliefBuffer=newRelief;const nextBank=bank('B');f.api.selectBank(nextBank);
  f.encode(oldScene);const second=f.passes[3].groups;
  assert.notStrictEqual(first[0],second[0]);assert.equal(second[0].descriptor.layout.bank,'B');
  assert.strictEqual(bindings(second[0]).get(18),oldRelief);assert.strictEqual(bindings(second[3]).get(0),metadata);
  const newMetadata={},newScene=f.api.createSceneBindGroup({},undefined,newMetadata);
  f.encode(newScene);assert.strictEqual(bindings(f.passes[5].groups[0]).get(18),newRelief);
  const count=f.created.length;f.encode(oldScene);assert.equal(f.created.length,count);
  f.api.selectBank(f.initialBank);f.encode(oldScene);assert.equal(f.created.length,count);
  assert.strictEqual(f.passes.at(-1).groups[0],first[0],'Returning to the same bank reuses only its own groups');
});
test('unknown views, stopped/paused banks and unsupported resource dependencies fail without dispatch',()=>{
  const unknown=fixture();assert.throws(()=>unknown.api.encodeCameraSolar(unknown.encoder,{}),/ownership/);assert.equal(unknown.events.length,0);
  for(const mode of ['stopped','paused','binding','resourceType']) {
    const f=fixture(),scene=f.api.createSceneBindGroup({},undefined,{}),next=bank();
    if(mode==='stopped')f.api.stop();
    if(mode==='paused')next.paused=true;
    if(mode==='binding')next.cameraSolar.program.bindGroups[1].entries=[{binding:99,buffer:{type:'uniform'}}];
    if(mode==='resourceType')next.cameraSolar.program.bindGroups[1].entries=[{binding:0,texture:{}}];
    f.api.selectBank(next);assert.throws(()=>f.encode(scene),/disposed|deferred|dependency/);
    assert.equal(f.passes.length,0);assert.equal(next.cameraSolar.groups.has(scene),false);
  }
});
test('actual RHI allocation gives three distinct16B uniform/storage buffers, default-off allocates none',()=>{
  const start=rhi.indexOf('    if(cameraSolarMetadata)for(let i=0;i<uniformBuffers.length;i++)cameraSolarBuffers.push(device.createBuffer({');assert.ok(start>=0);
  const snippet=rhi.slice(start,rhi.indexOf('));',start)+3),U={UNIFORM:1,STORAGE:2,COPY_DST:4,COPY_SRC:8};
  for(const enabled of [false,true]) {
    const allocated=[],uniformBuffers=[{},{},{}],context={cameraSolarMetadata:enabled,uniformBuffers,cameraSolarBuffers:[],GPUBufferUsage:U,
      device:{createBuffer(descriptor){const buffer={descriptor};allocated.push(buffer);return buffer;}}};
    vm.runInNewContext(snippet,context);assert.equal(allocated.length,enabled?3:0);
    if(enabled){assert.equal(allocated.reduce((sum,b)=>sum+b.descriptor.size,0),48);assert.equal(new Set(allocated).size,3);
      assert.ok(allocated.every(b=>b.descriptor.size===16&&b.descriptor.usage===15&&!uniformBuffers.includes(b)));}
  }
  assert.match(rhi,/for \(const buffer of cameraSolarBuffers\) buffer.destroy\(\);/);
  assert.match(rhi,/for\(const buffer of cameraSolarBuffers\)buffer.destroy\(\);/,'normal and constructor-failure cleanup source contracts');
  assert.doesNotMatch(rhi,/encodeCameraSolar/,'No stale pre-Trace host call');
  assert.match(rhi,/cameraSolarEligible:cameraSolarMetadata&&window.EngineCameraSolarMetadata.eligible\(uniformData\)/);
  const branch=targets.indexOf("if (passId === 'direct') {"),encode=targets.indexOf('proPipelines.encodeCameraSolar?.(encoder,sceneBindGroup,state.gbufHit0View,viewWidth,viewHeight,proPassOptions.cameraSolarEligible);',branch);
  assert.ok(branch>=0&&encode>branch&&encode<targets.indexOf('directTransport.encode(',branch));
});
test('actual constructor capability guard rejects unsupported modes; producer and consumer share the directPrepare job',()=>{
  const start=rhi.indexOf("    if(typeof cameraSolarMetadata!=='boolean')");assert.ok(start>=0);
  const end=rhi.indexOf('\n    if (!Number.isFinite(atmosphereQueryBudget)',start);assert.ok(end>start);
  const guard=rhi.slice(start,end);
  const valid={cameraSolarMetadata:true,worldGeometry:true,globalRelief:true,primaryWater:false,cooperativeAtmosphere:false};
  assert.doesNotThrow(()=>vm.runInNewContext(guard,valid));
  assert.doesNotThrow(()=>vm.runInNewContext(guard,{...valid,cameraSolarMetadata:false,worldGeometry:false,globalRelief:false,primaryWater:true}));
  for(const invalid of [{cameraSolarMetadata:1},{worldGeometry:false},{globalRelief:false},{primaryWater:true},{cooperativeAtmosphere:true}])
    assert.throws(()=>vm.runInNewContext(guard,{...valid,...invalid}),/Camera solar/);
  const blockStart=pipelines.indexOf("if(cameraSolarMetadata&&passId==='directPrepare'){");assert.ok(blockStart>=0);
  const block=pipelines.slice(blockStart,pipelines.indexOf('\n        }',blockStart)+10);
  assert.ok(block.indexOf('cameraSolarAPI.producer(')<block.indexOf('bank.cameraSolar='));
  assert.match(block,/compileSolar\(program.demand,'Camera solar demand'\)/);
  assert.match(block,/bank.cameraSolar=\{program,pipeline:metadataPipeline,demandPipeline,groups:new WeakMap\(\)\}/);
  assert.ok(block.indexOf('bank.cameraSolar=')<block.indexOf('cameraSolarAPI.consumer('));
  assert.doesNotMatch(block,/compilerAdmission\.(?:run|enqueue)/,'No nested compiler-admission job');
});
