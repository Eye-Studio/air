import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createAdaptiveAerial} from '../rhi/adaptive-aerial.mjs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');

test('browser adaptive preference starts on while backend stays opt-in and scene-scoped',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  assert.match(html,/<input type="checkbox" id="adaptiveAtmosphere" checked\s*\/>/);
  assert.match(source,/adaptiveAerialField = false/);
  assert.match(app,/adaptiveAerialField: ACTIVE_SCENE === 'earth' && !rocketMission && !precisionQA/);
});

test('coverage admission uses the same conservative envelope for all AA phases',()=>{
  const start=source.indexOf('coverage = window.EngineAerialFieldPolicy.estimateBodyCoverage({');
  const end=source.indexOf('bodyCoverage = coverage.fraction;',start);
  assert.ok(start>0&&end>start);
  const samples=[];
  for(const coverageSampleIndex of [0,1,2,3,4]) {
    vm.runInNewContext(source.slice(start,end),{
      coverage:null,view:{camPos:{},bodyCenter:{},coverageSampleIndex},frame:{fov:60},
      uniformData:new Float32Array(124),viewWidth:100,viewHeight:100,
      window:{EngineAerialFieldPolicy:{estimateBodyCoverage:input=>{samples.push(input.coverageSampleIndex);return {fraction:.5};}}},
    });
  }
  assert.deepEqual(samples,[1,1,1,1,1]);
});

test('manual selection cannot overtake pending automatic OFF publication',async()=>{
  const calls=[],owner=createAdaptiveAerial({enabled:true,prepare:async()=>{},publish:enabled=>{calls.push(enabled);return true;}});
  await owner.observeEligibleView(true);owner.beginFrame(true);owner.setRequested(false);
  const start=source.indexOf('      setAerialFieldEnabled(enabled) {'),end=source.indexOf('      waitForGpu()',start);
  const api=vm.runInNewContext(`({${source.slice(start,end)}})`,{adaptiveAerialOwner:owner,
    mutableRigidResources(){},exposureMeter:null,proPipelines:{setAerialFieldEnabled:value=>calls.push(value)}});
  assert.throws(()=>api.setAerialFieldEnabled(true),/Finish disabling/);assert.deepEqual(calls,[true]);
  assert.equal(owner.beginFrame(true),true);api.setAerialFieldEnabled(true);assert.deepEqual(calls,[true,false,true]);
  await owner.close();
});

test('view selection changes reset accumulation/motion and rewrite the same slot before dispatch',()=>{
  const uniforms = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-uniforms.js', import.meta.url), 'utf8'), uniforms);
  const start=source.indexOf('            const previous = aerialSelectionByView[viewSlot];');
  const end=source.indexOf('            lastAerialSelection =',start);
  assert.ok(start>0&&end>start);
  for(const [previous,active,reset]of [[undefined,false,false],[undefined,true,true],[false,true,true],[true,false,true],[true,true,false]]) {
    const writes=[],buffer={},data=new Float32Array(124),context={active,viewSlot:1,aerialSelectionByView:[true,previous],
      view: {}, overlayViews: [{}, {}], reliefWorldFrames: null,
      uploadWebGPUUniforms: uniforms.window.EngineWebGPUUniforms.uploadWebGPUUniforms,
      frame:{frameAlpha:.2,resetMotionBlur:false},uniformData:data,uniformBuffers:[{},buffer],
      device:{queue:{writeBuffer(...args){writes.push(args);}}},exposureMeter:{invalidate(){writes.push('exposure');}}};
    vm.runInNewContext(source.slice(start,end),context);
    assert.equal(context.aerialSelectionByView[1],active);assert.equal(context.aerialSelectionByView[0],true);
    assert.equal(writes.length,reset?2:0);assert.equal(context.frame.resetMotionBlur,reset);
    if(reset){assert.equal(context.frame.frameAlpha,1);assert.equal(data[23],1);assert.equal(writes[0][0],buffer);}
  }
});
