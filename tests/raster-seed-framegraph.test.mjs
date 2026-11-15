import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../rhi/webgpu-frame-targets.js',import.meta.url),'utf8');
const start=source.indexOf('      dispatchProRender('),end=source.indexOf('      dispose: destroyFrameTextures',start);
const method=source.slice(start,end).trim().replace(/,$/,'');
function fixture(order=['trace','output']){
  const calls=[],trace={},output={},scene={},primary={};
  const encoder={beginComputePass({label}){calls.push(label);return{setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};}};
  const pro={pipelines:{trace,output},getDispatchOrder:()=>order};
  const owner={tracksSceneContent:true};
  pro.ownsAtmosphereSolarHistory=o=>o===owner;
  const window={EngineAtmosphereSolarHistory:{encode(){calls.push('history');}}};
  const api=new Function('window',`let generation=3,currentViewSlot=1;
    const targetWidth=16,targetHeight=8,aerialComparison=null,state={};return {${method}};`)(window);
  return{calls,owner,encoder,scene,primary,draw(options={}){
    return api.dispatchProRender(encoder,pro,scene,{trace:primary,output:{}},options);
  }};
}

test('framegraph replaces only trace and observes completed seeded primary before lighting',()=>{
  const f=fixture();f.draw({encodeSeededPrimary(input){
    assert.equal(input.encoder,f.encoder);assert.equal(input.sceneBindGroup,f.scene);assert.equal(input.primaryBindGroup,f.primary);
    assert.equal(input.targetGeneration,3);assert.equal(input.viewSlot,1);
    assert.deepEqual(input.viewport,{x:0,y:0,width:16,height:8});f.calls.push('seed-raster','covered','fallback');return true;
  },afterPrimaryTrace(){f.calls.push('observe');}});
  assert.deepEqual(f.calls,['seed-raster','covered','fallback','observe','pro-output']);
});

test('unavailable seeded primary falls back to the original trace without affecting output',()=>{
  for(const options of [{},{encodeSeededPrimary:()=>false}]){
    const f=fixture();f.draw(options);assert.deepEqual(f.calls,['pro-trace','pro-output']);
  }
});

test('invalid, asynchronous and mixed producers abort instead of racing lighting',()=>{
  for(const callback of [()=>undefined,()=>Promise.resolve(true),()=>{throw Error('seed failed');}]){
    const f=fixture();assert.throws(()=>f.draw({encodeSeededPrimary:callback}));assert.deepEqual(f.calls,[]);
  }
  assert.throws(()=>fixture().draw({encodeSeededPrimary:true}),/function/);
  assert.throws(()=>fixture().draw({encodeSeededPrimary:()=>true,encodePrimarySurfaces(){}}),/cannot mix/);
});

test('seeded primary cannot mint canonical tracked atmosphere history',()=>{
  const f=fixture(['trace','atmosphere']);
  assert.throws(()=>f.draw({encodeSeededPrimary:()=>true,atmosphereSolarHistory:{owner:f.owner}}),/canonical primary producer/);
  assert.equal(f.calls.includes('history'),false);
  const fallback=fixture(['trace','atmosphere']);
  fallback.draw({encodeSeededPrimary:()=>false,atmosphereSolarHistory:{owner:fallback.owner}});
  assert.deepEqual(fallback.calls,['pro-trace','history']);
});

test('renderer view bridge forwards final frame words by copy and stays disabled by default',()=>{
  const host=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const start=host.indexOf('            encodeSeededPrimary: encodeSeededPrimary ?');
  const end=host.indexOf('            encodePrimarySurfaces:',start);
  const field=host.slice(start,end).trim();
  const uniformData=new Float32Array(124),view={},frame={};uniformData[107]=3;
  const make=new Function('encodeSeededPrimary','uniformData','view','frame',`return {${field}};`);
  assert.equal(make(null,uniformData,view,frame).encodeSeededPrimary,undefined);
  let received;
  const bridge=make(input=>{received=input;input.uniforms[107]=9;return true;},uniformData,view,frame);
  assert.equal(bridge.encodeSeededPrimary({targetGeneration:7}),true);
  assert.equal(received.view,view);assert.equal(received.frame,frame);assert.equal(received.targetGeneration,7);
  assert.equal(uniformData[107],3);
});
