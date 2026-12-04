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
  assert.match(app,/adaptiveAerialField: \(ACTIVE_SCENE === 'earth' && !rocketMission && !precisionQA/);
  assert.match(app,/const rocketAerialAutoQARoute = rocketMission && framePerfEnabled/);
  assert.match(app,/get\('rocketAerialAutoQA'\) === '1'/);
  assert.match(app,/get\('aerialField'\) !== '1'/);
  assert.match(app,/\|\| rocketAerialAutoQA,/);
});

test('committed global relief schema tracks uploads and transactions', () => {
  const buffers = readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8');
  assert.match(buffers, /let committedGlobalReliefSchema = 0;/);
  assert.match(buffers, /get committedGlobalReliefSchema\(\)/);
  assert.match(buffers, /committedGlobalReliefSchema = packet\[0\]/);
  assert.match(buffers, /committedGlobalReliefSchema = candidateSchema/);
  assert.match(buffers, /committedGlobalReliefSchema = previousSchema/);
});

test('rocket aerial auto gates prep eligibility and coverage on committed schema4 and ready relief bank',()=>{
  assert.match(source,/rocketAerialAutoQA = false/);
  assert.match(source,/const rocketPairReliefPresented = \(\) =>/);
  assert.match(source,/sceneBuffers\.committedGlobalReliefSchema !== 4/);
  assert.match(source,/status\?\.state === 'ready' && status\?\.requested != null/);
  assert.doesNotMatch(source,/status\?\.current === 'point-pair-v3-v4'/);
  assert.match(source,/const rocketAerialPairGateOpen = \(\) => !rocketAerialAutoQA \|\| rocketPairReliefPresented\(\)/);
  assert.match(source,/wantsAerial && rocketAerialPairGateOpen\(\)/);
  assert.match(source,/canUseAerialFieldSource\(\) && rocketAerialPairGateOpen\(\)/);
  assert.doesNotMatch(source,/resyncRocketAerialAdaptiveRelief/);
  assert.doesNotMatch(source,/rocketAerialAutoQA && enabled && !rocketPairReliefPresented/);
});

test('rocket aerial owner publication stays separate from per-view dispatch under schema transitions',async()=>{
  const calls=[];
  let committedSchema=3;
  let reliefStatus={state:'ready',requested:'point-pair-v3-v4'};
  let aerialFieldEnabled=false;
  const sceneBuffers={get committedGlobalReliefSchema(){return committedSchema;}};
  const proPipelines={getReliefSourceStatus:()=>reliefStatus,
    setAerialFieldEnabled:enabled=>{const changed=aerialFieldEnabled!==enabled;aerialFieldEnabled=enabled;if(changed)calls.push(enabled);return changed;},
    prepareAerialField:async()=>{calls.push('prepare');},
    get aerialFieldEnabled(){return aerialFieldEnabled;},
    canUseAerialFieldSource:()=>true,
    getAerialFieldRuntime:view=>aerialFieldEnabled&&view.bodyCoverage>=0.5?{ok:true}:null};
  const rocketAerialAutoQA=true;
  const rocketPairReliefPresented=()=>{
    if(!rocketAerialAutoQA)return true;
    if(sceneBuffers.committedGlobalReliefSchema!==4)return false;
    const status=proPipelines.getReliefSourceStatus?.();
    return status?.state==='ready'&&status?.requested!=null;
  };
  const rocketAerialPairGateOpen=()=>!rocketAerialAutoQA||rocketPairReliefPresented();
  const owner=createAdaptiveAerial({enabled:true,prepare:()=>proPipelines.prepareAerialField(),
    publish:enabled=>proPipelines.setAerialFieldEnabled(enabled),isClosed:()=>false});
  const dispatchActive=bodyCoverage=>{const effective=rocketAerialPairGateOpen()?bodyCoverage:0;
    return Boolean(proPipelines.getAerialFieldRuntime({bodyCoverage:effective}));};
  const observe=bodyCoverage=>owner.observeEligibleView(rocketAerialPairGateOpen()
    &&proPipelines.canUseAerialFieldSource()&&bodyCoverage>=0.5);
  await observe(1);assert.equal(calls.length,0);assert.equal(dispatchActive(1),false);
  reliefStatus={state:'compiling',requested:'point-pair-v3-v4'};
  await observe(1);assert.equal(calls.length,0);
  committedSchema=4;reliefStatus={state:'ready',requested:'point-pair-v3-v4'};
  await observe(1);
  while(owner.getStatus().state==='preparing')await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,['prepare']);
  assert.equal(owner.beginFrame(true),true);assert.equal(owner.getStatus().active,true);
  assert.deepEqual(calls,['prepare',true]);assert.equal(dispatchActive(1),true);
  calls.length=0;assert.equal(owner.beginFrame(true),false);assert.equal(owner.getStatus().active,true);
  committedSchema=3;await observe(1);assert.deepEqual(calls,[]);assert.equal(owner.getStatus().active,true);
  assert.equal(dispatchActive(0),false);assert.equal(dispatchActive(1),false);
  committedSchema=4;await observe(1);assert.deepEqual(calls,[]);assert.equal(dispatchActive(1),true);
  await owner.close();
});

test('publish false return still marks adaptive aerial owner active',async()=>{
  const owner=createAdaptiveAerial({enabled:true,prepare:async()=>{},publish:()=>false,isClosed:()=>false});
  await owner.observeEligibleView(true);while(owner.getStatus().state!=='prepared')await new Promise(r=>setImmediate(r));
  assert.equal(owner.beginFrame(true),false);assert.equal(owner.getStatus().active,true);
  await owner.close();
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
