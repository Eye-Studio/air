import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createCameraSolarRhiPair} from '../tools/helpers/camera-solar-rhi-pair.mjs';

const globals={GPUBufferUsage:globalThis.GPUBufferUsage,GPUMapMode:globalThis.GPUMapMode};
before(()=>Object.assign(globalThis,{GPUBufferUsage:{MAP_READ:1,COPY_DST:8},GPUMapMode:{READ:1}}));
after(()=>Object.assign(globalThis,globals));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const uniform='@group(0) @binding(20) var<uniform> cameraSolarMetadata: vec4f;';
function fixture(options={}) {
  const saved=new Map(),resources=[],passes=[],copies=[],submissions=[],scopes=[];
  const helper=createCameraSolarRhiPair({primaryDemand:options.primaryDemand??false,costPolicy:options.costPolicy??false,save:async(name,value)=>{
    if(options.saveFailure&&name.endsWith('.hdr.bin'))throw Error('save failed');
    assert.ok(!saved.has(name),name);saved.set(name,value);
  }});
  const candidate={name:'cached-direct'},canonical={name:'inline-direct'},layout={name:'shared-layout'},selector={};
  const host={window:{EngineCameraSolarMetadata:{...(options.primaryDemand?{version:options.costPolicy?3:2}:{}),producer(){},consumer(source,value){assert.strictEqual(value,selector);return source+'\n'+uniform;}}}};
  const original='fn directMain() {}';
  function install(){helper.install(host);return host.window.EngineCameraSolarMetadata.consumer(original,selector);}
  function track(){const code=install(),module={};helper.module(module,{code});helper.pipeline(candidate,{layout,compute:{module}});}
  const device={pushErrorScope:type=>scopes.push(['push',type]),async popErrorScope(){scopes.push(['pop']);return options.validationFailure?{message:'validation failed'}:null;},
    createShaderModule(descriptor){return {descriptor,async getCompilationInfo(){return {messages:options.compileFailure?[{type:'error',message:'bad shader'}]:[]};}};},
    async createComputePipelineAsync(descriptor){assert.strictEqual(descriptor.layout,layout);assert.equal(descriptor.compute.entryPoint,'directMain');canonical.descriptor=descriptor;return canonical;},
    createBuffer(descriptor){
      if(options.secondAllocationFailure&&resources.length===1)throw Error('second allocation failed');
      const buffer={descriptor,data:Buffer.alloc(descriptor.size),mapState:'unmapped',destroyed:0,
        async mapAsync(mode){assert.equal(mode,1);this.mapState='pending';if(options.mapFailure&&descriptor.size===16)throw Error('map failed');this.mapState='mapped';},
        getMappedRange(){return this.data.buffer.slice(this.data.byteOffset,this.data.byteOffset+this.data.byteLength);},
        unmap(){this.mapState='unmapped';},destroy(){this.destroyed++;}};resources.push(buffer);return buffer;
    },
    createCommandEncoder(){const operations=[];return {
      copyTextureToBuffer(source,destination,size){copies.push({kind:'HDR',source,destination,size});operations.push(()=>source.texture.data.copy(destination.buffer.data));},
      copyBufferToBuffer(source,sourceOffset,destination,destinationOffset,size){copies.push({kind:'metadata',source,size});operations.push(()=>source.data.copy(destination.data,destinationOffset,sourceOffset,sourceOffset+size));},
      finish(){return operations;},
    };},queue:{submit(commands){submissions.push(commands);for(const command of commands)for(const operation of command)operation();}},
  };
  const encoder={beginComputePass(descriptor){const record={descriptor,pipelines:[],groups:[],dispatches:[],ended:0};passes.push(record);return {
    setPipeline(value){record.pipelines.push(value);},setBindGroup(...args){record.groups.push(args);},
    dispatchWorkgroups(...args){record.dispatches.push(args);},end(){record.ended++;},
  };},finish(){return 'real encoder finish';}};
  function metadata(od=-1,flag=1){const data=Buffer.alloc(16);[-1,0,0,flag].forEach((v,i)=>data.writeFloatLE(i===0?od:v,i*4));return {data};}
  function scene(buffer){const group={};helper.group(group,{entries:[{binding:0,resource:{buffer:{name:'FrameUBO'}}},{binding:20,resource:{buffer}}]});return group;}
  function target(fill=3){const texture={format:'rgba16float',width:512,height:320,data:Buffer.alloc(4096*320,fill),createView(){return {};}};
    helper.texture(texture);const view=texture.createView(),group={};helper.group(group,{entries:[{binding:5,resource:view}]});return {texture,view,group};}
  function frame(sceneGroup,targetGroup){const proxy=helper.interceptEncoder(encoder),pass=proxy.beginComputePass({label:'pro-atmosphere'});
    pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,targetGroup);pass.end();return proxy;}
  return {helper,device,candidate,canonical,layout,host,selector,original,track,install,saved,resources,passes,copies,submissions,scopes,encoder,
    metadata,scene,target,frame,async ready(){track();await helper.prepare(device);}};
}

test('canonical/candidate switch replaces only the tracked direct pipeline and suppresses only the exact producer label',async()=>{
  const f=fixture();await f.ready();const other={name:'unrelated'},proxy=f.helper.interceptEncoder(f.encoder);
  f.helper.selectFrameVariant('canonical');
  const suppressed=proxy.beginComputePass({label:'camera-solar-metadata'});suppressed.setPipeline(other);suppressed.setBindGroup(3,{});suppressed.dispatchWorkgroups(1);suppressed.end();
  assert.equal(f.passes.length,1);assert.equal(f.passes[0].ended,1);
  assert.deepEqual(f.passes[0].pipelines,[]);assert.deepEqual(f.passes[0].dispatches,[]);
  const direct=proxy.beginComputePass({label:'direct-stage-prepare'});direct.setPipeline(f.candidate);direct.setPipeline(other);direct.setBindGroup(2,{},[16]);direct.dispatchWorkgroups(2,3);direct.end();
  assert.deepEqual(f.passes[1].pipelines,[f.canonical,other]);assert.deepEqual(f.passes[1].groups[0].slice(0,1),[2]);assert.deepEqual(f.passes[1].groups[0][2],[16]);
  assert.deepEqual(f.passes[1].dispatches,[[2,3]]);assert.equal(f.passes[1].ended,1);assert.equal(proxy.finish(),'real encoder finish');
  proxy.beginComputePass({label:'camera-solar-metadata-other'}).end();assert.equal(f.passes.length,3);
  f.helper.selectFrameVariant('candidate');const producer=proxy.beginComputePass({label:'camera-solar-metadata'});producer.setPipeline(other);producer.dispatchWorkgroups(1);producer.end();
  const cached=proxy.beginComputePass({label:'direct-stage-prepare'});cached.setPipeline(f.candidate);cached.end();
  assert.strictEqual(f.passes.at(-1).pipelines[0],f.candidate);
});
test('actual tracked atmosphere1:5 target and scene20 metadata are copied exactly with candidate1/canonical0 flags',async()=>{
  const f=fixture();await f.ready();
  for(const [variant,flag]of [['candidate',1],['canonical',0]]){
    f.helper.selectFrameVariant(variant);const buffer=f.metadata(-7,flag),scene=f.scene(buffer),target=f.target(flag+3);
    const proxy=f.frame(scene,target.group);
    const unrelated=proxy.beginComputePass({label:'other-output'});unrelated.setBindGroup(1,{});unrelated.end();
    const report=await f.helper.capture(variant);
    assert.deepEqual(f.saved.get(variant+'.hdr.bin'),target.texture.data);assert.deepEqual(f.saved.get(variant+'.metadata.bin'),buffer.data);
    assert.equal(report.sha256,sha(target.texture.data));assert.equal(report.metadataSha256,sha(buffer.data));assert.equal(report.variant,variant);
    assert.deepEqual([report.width,report.height,report.bytesPerRow],[512,320,4096]);
    assert.strictEqual(f.copies.at(-2).source.texture,target.texture);assert.strictEqual(f.copies.at(-1).source,buffer);assert.equal(f.copies.at(-1).size,16);
  }
  assert.equal(f.submissions.length,2);assert.ok(f.resources.every(r=>r.destroyed===1&&r.mapState==='unmapped'));
  assert.deepEqual(f.resources.map(r=>[r.descriptor.size,r.descriptor.usage]),[[1310720,9],[16,9],[1310720,9],[16,9]]);
});
test('installation, pipeline tracking and preparation fail closed on missing dependencies, collisions and invalid variants',async()=>{
  const f=fixture();assert.throws(()=>f.helper.install({window:{}}));assert.throws(()=>f.helper.selectFrameVariant('canonical'));
  await assert.rejects(f.helper.prepare(f.device));
  f.track();assert.throws(()=>f.host.window.EngineCameraSolarMetadata.consumer('different source',f.selector),/immutable/);
  const second={};f.helper.module(second,{code:uniform});assert.throws(()=>f.helper.pipeline({}, {layout:f.layout,compute:{module:second}}));
  await f.helper.prepare(f.device);assert.throws(()=>f.helper.selectFrameVariant('other'));
  const missing=fixture();missing.install();missing.helper.pipeline(missing.candidate,{layout:missing.layout,compute:{module:{}}});await assert.rejects(missing.helper.prepare(missing.device));
  for(const flag of ['compileFailure','validationFailure']){const invalid=fixture({[flag]:true});invalid.track();await assert.rejects(invalid.helper.prepare(invalid.device));assert.equal(invalid.scopes.at(-1)[0],'pop');}
});
test('capture requires current tracked resources and valid HDR shape/metadata, cleanup survives map/save failures',async()=>{
  const missing=fixture();await missing.ready();await assert.rejects(missing.helper.capture('absent'));assert.equal(missing.resources.length,0);
  assert.throws(()=>missing.frame(missing.scene(missing.metadata()),{}),/ownership/);
  const noScene=fixture();await noScene.ready();assert.throws(()=>noScene.frame({},noScene.target().group),/view ownership/);assert.equal(noScene.resources.length,0);
  for(const mode of ['mapFailure','saveFailure','badFlag','nonfinite','badShape']){
    const f=fixture({[mode]:true});await f.ready();const buffer=f.metadata(),target=f.target();
    if(mode==='badFlag')buffer.data.writeFloatLE(0,12);if(mode==='nonfinite')buffer.data.writeFloatLE(NaN,0);if(mode==='badShape')target.texture.width=511;
    f.frame(f.scene(buffer),target.group);await assert.rejects(f.helper.capture(mode));
    assert.ok(f.resources.every(r=>r.destroyed===1&&r.mapState==='unmapped'),mode+' cleanup');
    if(mode==='badShape')assert.equal(f.resources.length,0);
  }
});
test('allocation failure must not leak the first readback buffer',async()=>{
  const f=fixture({secondAllocationFailure:true});await f.ready();f.frame(f.scene(f.metadata()),f.target().group);
  await assert.rejects(f.helper.capture('allocation-failure'),/allocation/);
  assert.equal(f.resources.length,1);assert.equal(f.resources[0].destroyed,1,'First allocation must be destroyed if second allocation fails');
});
test('later unrelated scene bindings must not change metadata paired with the actual atmosphere output',async()=>{
  const f=fixture();await f.ready();const expected=f.metadata(-7),unrelated=f.metadata(99),target=f.target();
  const proxy=f.frame(f.scene(expected),target.group),other=proxy.beginComputePass({label:'other-view-output'});
  other.setBindGroup(0,f.scene(unrelated));other.end();await f.helper.capture('paired-view');
  assert.deepEqual(f.saved.get('paired-view.metadata.bin'),expected.data,'Capture must retain atmosphere-scene metadata, not an unrelated later pass');
});

test('v2 demand contract is explicit and canonical graph omits both added GPU passes',async()=>{
  const legacy=fixture();legacy.host.window.EngineCameraSolarMetadata.version=2;assert.throws(()=>legacy.install(),/Explicit primary demand/);
  const f=fixture({primaryDemand:true});await f.ready();f.helper.selectFrameVariant('canonical');
  const proxy=f.helper.interceptEncoder(f.encoder);
  for(const label of ['camera-solar-demand','camera-solar-metadata']){
    const p=proxy.beginComputePass({label,timestampWrites:{beginningOfPassWriteIndex:1}});
    p.setPipeline({});p.dispatchWorkgroups(4,5);p.end();
  }
  assert.equal(f.passes.length,0,'Canonical frame must not pay added empty-pass GPU cost');
  f.helper.selectFrameVariant('candidate');f.frame(f.scene(f.metadata(0,2)),f.target().group);
  const report=await f.helper.capture('no-primary-miss');assert.equal(report.primaryDemand,true);
  const invalid=fixture({primaryDemand:true});await invalid.ready();invalid.frame(invalid.scene(invalid.metadata(12,2)),invalid.target().group);
  await assert.rejects(invalid.helper.capture('stale-no-miss'),/Skipped camera query/);
  assert.ok(invalid.resources.every(r=>r.destroyed===1));
});
test('v3 cost protocol explicitly admits cleared inline fallback without reinterpreting v2',async()=>{
  const wrong=fixture({primaryDemand:true});wrong.host.window.EngineCameraSolarMetadata.version=3;
  assert.throws(()=>wrong.install(),/contract/);
  const f=fixture({primaryDemand:true,costPolicy:true});await f.ready();
  f.frame(f.scene(f.metadata(0,0)),f.target().group);
  assert.equal((await f.helper.capture('cost-inline')).costPolicy,'grazing-v3');
  const invalid=fixture({primaryDemand:true,costPolicy:true});await invalid.ready();
  invalid.frame(invalid.scene(invalid.metadata(1,0)),invalid.target().group);
  await assert.rejects(invalid.helper.capture('stale-cost-inline'),/cleared canonical fallback/);
});
