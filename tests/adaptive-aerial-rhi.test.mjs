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
  const expression = app.match(/adaptiveAerialField:([^]*?),\s*lazyPrimaryTransmission,/);
  assert.ok(expression, 'find browser aerial admission expression');
  const admits = (overrides = {}) => vm.runInNewContext(expression[1], {
    ACTIVE_SCENE: 'earth', rocketMission: false, precisionQA: false,
    adaptiveAtmosphereCheckbox: { checked: true }, framePerfEnabled: true,
    location: { hostname: 'localhost', search: '?aerialAuto=1' },
    planetReliefPolicy: { global: true }, waterBodies: [], forcePrimaryTransmission: false,
    URLSearchParams, ...overrides,
  });
  assert.equal(admits(), true);
  assert.equal(admits({ adaptiveAtmosphereCheckbox: { checked: false }, framePerfEnabled: false }), false);
  assert.equal(admits({ ACTIVE_SCENE: 'orbit' }), true);
  assert.equal(admits({ ACTIVE_SCENE: 'orbit', location: { hostname: 'airengine.tech', search: '?aerialAuto=1' } }), false);
  assert.equal(admits({ ACTIVE_SCENE: 'rocket', rocketMission: true }), false);
  const rocket = { ACTIVE_SCENE: 'rocket', rocketMission: {},
    location: { hostname: 'localhost', search: '?rocketAerialFieldQA=1' } };
  assert.equal(admits(rocket), true);
  assert.equal(admits({ ...rocket, location: { ...rocket.location, hostname: 'airengine.tech' } }), false);
  assert.equal(admits({ ...rocket, framePerfEnabled: false }), false);
  assert.equal(admits({ ...rocket, planetReliefPolicy: { global: false } }), false);
  assert.equal(admits({ ...rocket, waterBodies: [{}] }), false);
  assert.equal(admits({ ...rocket, forcePrimaryTransmission: true }), false);
  assert.equal(admits({ ...rocket, precisionQA: true }), false);
  assert.equal(admits({ precisionQA: true }), false);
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
  const start=source.indexOf('            const previous = aerialSelectionByView[viewSlot];');
  const end=source.indexOf('            lastAerialSelection =',start);
  assert.ok(start>0&&end>start);
  for(const [previous,active,reset]of [[undefined,false,false],[undefined,true,true],[false,true,true],[true,false,true],[true,true,false]]) {
    const writes=[],buffer={},data=new Float32Array(124),context={active,viewSlot:1,aerialSelectionByView:[true,previous],
      frame:{frameAlpha:.2,resetMotionBlur:false},uniformData:data,uniformBuffers:[{},buffer],
      device:{queue:{writeBuffer(...args){writes.push(args);}}},exposureMeter:{invalidate(){writes.push('exposure');}}};
    vm.runInNewContext(source.slice(start,end),context);
    assert.equal(context.aerialSelectionByView[1],active);assert.equal(context.aerialSelectionByView[0],true);
    assert.equal(writes.length,reset?2:0);assert.equal(context.frame.resetMotionBlur,reset);
    if(reset){assert.equal(context.frame.frameAlpha,1);assert.equal(data[23],1);assert.equal(writes[0][0],buffer);}
  }
});
