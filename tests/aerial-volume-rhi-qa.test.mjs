import test from 'node:test';
import assert from 'node:assert/strict';
import {createAerialVolumeRhiQa as create} from '../tools/helpers/aerial-volume-rhi-qa.mjs';
import {buildAerialVolume} from '../shaders/webgpu/aerial-volume.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const config={tilePixels:16,depthSegments:8,farDistance:1e6,depthScale:1};
const entry=(binding,access,format)=>({binding,visibility:4,storageTexture:{access,format,viewDimension:'2d'}});
const producer=()=>({entries:[entry(0,'read-only','rgba32float'),entry(2,'read-only','rgba16float'),entry(10,'write-only','rgba32float')]});
const resolve=()=>({entries:[0,1,2,3,5,9,10].map(b=>entry(b,b===5?'write-only':'read-only',b===0||b===10?'rgba32float':'rgba16float'))});

test('actual source builder is aliased without recursion and configuration is detached',async()=>{
  const h=await loadRayTransport('direct'),window=h.window;
  window.EngineWebGPUAerialField={create(){throw Error('Legacy owner must not run');}};
  const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
    maxSpheres:1,worldGeometry:true,primaryWater:false,primarySkyDeferred:false,pruneStageFunctions:false});
  const expected=buildAerialVolume(window,source,config),original=window.EngineAerialField;
  const options={...config},qa=create({config:options,maxBytes:64*1024**2});qa.install(window);options.depthSegments=100;
  const actual=window.EngineAerialField.build(source);
  assert.equal(actual.producer.replace('fn aerialFieldMain(', 'fn aerialVolumeMain('),expected.producer);
  assert.equal(actual.resolve,expected.resolve);assert.equal(qa.receipt().buildCount,1);
  assert.equal(qa.receipt().config.depthSegments,8);assert.ok(Object.isFrozen(qa.receipt().config));
  assert.notEqual(window.EngineAerialField,original);assert.throws(()=>qa.install(window),/already/);
  window.EngineAerialField.build(source);assert.equal(qa.receipt().buildCount,2);
});

test('only exact legacy field layouts adapt, without caller mutation',()=>{
  const qa=create({config,maxBytes:1e7});qa.install({EngineAerialField:{build(){}},EngineWebGPUAerialField:{create(){}}});
  for(const desc of [producer(),resolve()]){
    const before=structuredClone(desc),adapted=qa.adaptBindGroupLayoutDescriptor(desc);
    assert.deepEqual(desc,before);assert.equal(adapted.entries.at(-1).storageTexture.viewDimension,'3d');
    if(desc.entries.length===3)assert.deepEqual(adapted.entries.map(e=>e.binding),[10]);
  }
  const unrelated={entries:[entry(0,'read-only','rgba32float')]};assert.equal(qa.adaptBindGroupLayoutDescriptor(unrelated),unrelated);
  for(const mutate of [d=>d.entries.pop(),d=>d.entries[0].visibility=2,d=>d.entries[0].storageTexture.access='write-only',
    d=>d.entries[1].storageTexture.format='rgba32float',d=>d.entries[2].storageTexture.viewDimension='3d']){
    const d=producer();mutate(d);
    if(d.entries.some(e=>e.binding===10))assert.throws(()=>qa.adaptBindGroupLayoutDescriptor(d));
  }
  assert.equal(qa.receipt().layoutAdaptationCount,2);
});

test('owner adapter injects normalized config, preserves inputs and counts only successful paired encodes',()=>{
  globalThis.GPUTextureUsage={STORAGE_BINDING:8};
  const events=[],textures=[],groups=[];
  const device={limits:{maxTextureDimension3D:2048},createTexture(desc){textures.push(desc);return {createView(){return {};},destroy(){events.push('destroy');}};},
    createBindGroup(desc){groups.push(desc);return {};}};
  const window={EngineAerialField:{build(){}},EngineWebGPUAerialField:{create(){throw Error('old owner');}}};
  const qa=create({config,maxBytes:1e7});qa.install(window);const owner=window.EngineWebGPUAerialField.create({device});
  const options={encoder:{beginComputePass({label}){events.push(label);return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(...n){events.push(n);},end(){events.push('end');}};}},
    sceneBindGroup:{},runtime:{producer:{},resolve:{},producerLayout:{},resolveLayout:{}},
    views:Object.fromEntries(['gbufHit0View','gbufHit1View','gbufHit2View','gbufHit3View','fxColorView','litColorView'].map(k=>[k,{}])),
    input:'litColor',targetWidth:1024,targetHeight:320,viewWidth:512,viewHeight:320,viewOffsetX:512};
  owner.encode(options);assert.equal(options.runtime.volumeConfig,undefined);
  assert.deepEqual(textures[0].size,[66,21,9]);assert.deepEqual(events.slice(0,6),['aerial-volume-produce',[5,3,9],'end','aerial-volume-resolve',[64,40,1],'end']);
  owner.encode(options);assert.equal(textures.length,1);assert.equal(groups.length,2);
  assert.throws(()=>owner.encode({...options,input:'bad'}));
  const r=qa.receipt();assert.equal(r.ownerCount,1);assert.equal(r.encodeCount,2);assert.equal(r.producerCount,2);assert.equal(r.resolveCount,2);
  owner.dispose();assert.equal(events.at(-1),'destroy');
});
