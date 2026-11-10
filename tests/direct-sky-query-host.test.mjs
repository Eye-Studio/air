import test from 'node:test';
import assert from 'node:assert/strict';
import {realSourceSession} from './helpers/pro-real-source-session.mjs';
const defaults={primarySkyQueries:true,worldGeometry:true,primaryWater:false,cloudTransport:false};
function capturePlans(f){const plans=[];f.window.EngineWebGPUGlassTransport={createWebGPUTransport:o=>(plans.push(o),{dispose(){}})};return plans;}
async function cloudPrepared(api){
  for(let i=0;i<50;i++){
    const status=api.getCloudTransportStatus();
    if(status.state==='prepared')return;
    assert.notEqual(status.state,'error',status.error);
    await new Promise(setImmediate);
  }
  assert.fail('Cloud bank did not finish bounded fake-device preparation');
}
test('actual controller compiles the sky catalog and allocates its matching stable plan',async()=>{
  const f=await realSourceSession(),plans=capturePlans(f),api=await f.create(defaults);
  try{
    const key=api.getDirectTransportPlanKey(),plan=JSON.parse(key);
    assert.equal(plan.recordStride,464);assert.equal(plan.stages.length,9);
    assert.equal(plan.stages.find(s=>s[0]==='directSkySunBody')[2],13);
    api.createDirectTransportResources(320,192);
    assert.equal(plans[0].recordStride,464);assert.equal(plans[0].stages.length,9);
    assert.equal(api.pipelines.directSkyViewBody,api.pipelines.directSkySunBody,'Identical module/layout must share the compiler cache');
    assert.equal(f.codes.filter(code=>code.includes('struct DirectSkyQuery')).length,8);
    assert.equal(api.getDirectTransportPlanKey(),key);
  }finally{await api.stopCompilation();}
});
test('cloud upgrade prepares only canonical Direct leaves and publishes its16B plan atomically',async()=>{
  const f=await realSourceSession(),plans=capturePlans(f),api=await f.create(defaults);
  try{
    const clearKey=api.getDirectTransportPlanKey();api.createDirectTransportResources(320,192);
    const before=f.codes.length;api.setCloudTransportDemand(true);
    assert.equal(api.publishCloudTransport(),false);assert.equal(api.getDirectTransportPlanKey(),clearKey);
    await cloudPrepared(api);
    assert.equal(api.getDirectTransportPlanKey(),clearKey,'Preparation cannot publish a different allocation contract');
    assert.equal(f.codes.slice(before).filter(code=>code.includes('struct DirectSkyQuery')).length,0);
    assert.equal(api.publishCloudTransport(),true);
    const cloudKey=api.getDirectTransportPlanKey();assert.notEqual(cloudKey,clearKey);
    assert.equal(JSON.parse(cloudKey).recordStride,16);assert.equal(JSON.parse(cloudKey).stages.length,5);
    assert.equal(api.pipelines.directSkyResolve,undefined);
    api.createDirectTransportResources(320,192);assert.equal(plans[1].recordStride,16);assert.equal(plans[1].stages.length,5);
  }finally{await api.stopCompilation();}
});
test('equal plans share keys across relief-source publication and rollback',async()=>{
  const f=await realSourceSession(),api=await f.create({...defaults,globalRelief:true,reliefSourceCapability:'overview-v1'});
  let lease;
  try{
    const key=api.getDirectTransportPlanKey();lease=await api.prepareReliefSourceCapability('full');
    assert.equal(api.getDirectTransportPlanKey(),key);assert.equal(lease.commit(),true);
    assert.equal(api.reliefSourceCapability,'full');assert.equal(api.getDirectTransportPlanKey(),key);
    lease.rollback();assert.equal(api.reliefSourceCapability,'overview-v1');assert.equal(api.getDirectTransportPlanKey(),key);
  }finally{lease?.dispose();await api.stopCompilation();}
});
test('failed cloud preparation cannot publish or replace the accepted clear plan',async()=>{
  const f=await realSourceSession(),api=await f.create(defaults);
  try{
    const key=api.getDirectTransportPlanKey(),pipelines=api.pipelines;
    f.device.createComputePipelineAsync=async()=>{throw Error('controlled cloud pipeline failure');};
    api.setCloudTransportDemand(true);
    let failed=false;
    for(let i=0;i<50;i++){
      if(api.getCloudTransportStatus().state==='error'){failed=true;break;}
      await new Promise(setImmediate);
    }
    assert.equal(failed,true,'Cloud failure must be observable');
    assert.equal(api.publishCloudTransport(),false);
    assert.equal(api.getDirectTransportPlanKey(),key);
    assert.equal(api.pipelines,pipelines);
  }finally{await api.stopCompilation();}
});
test('default and initial-cloud banks remain canonical; incompatible capability combinations reject',async()=>{
  for(const options of [{worldGeometry:true,cloudTransport:false},{...defaults,cloudTransport:true}]){
    const f=await realSourceSession(),plans=capturePlans(f),api=await f.create(options);
    try{api.createDirectTransportResources(64,32);assert.equal(plans[0].recordStride,16);assert.equal(plans[0].stages.length,5);}
    finally{await api.stopCompilation();}
  }
  const f=await realSourceSession();
  for(const options of [{...defaults,primarySkyQueries:1},{...defaults,worldGeometry:false},
    {...defaults,primaryWater:true},{...defaults,cooperativeAtmosphere:true},
    {...defaults,proPrimarySkyMiss:false},{...defaults,localShadowQueries:true}])
    await assert.rejects(f.create(options),/Primary sky queries/);
});
test('composed sky and surface transport shares one body pipeline and preserves cloud publication',async()=>{
  const f=await realSourceSession(),plans=capturePlans(f),api=await f.create({...defaults,primarySolarQueries:true});
  try{
    const clear=api.getDirectTransportPlanKey();
    assert.equal(JSON.parse(clear).recordStride,464);assert.equal(JSON.parse(clear).stages.length,11);
    assert.equal(api.pipelines.directSkyViewBody,api.pipelines.directSkySunBody);
    assert.equal(api.pipelines.directSkyViewBody,api.pipelines.directSolarAirBody);
    assert.equal(f.codes.filter(code=>code.includes('struct DirectSkyQuery')).length,9);
    api.createDirectTransportResources(320,192);assert.equal(plans[0].stages.length,11);
    const before=f.codes.length;api.setCloudTransportDemand(true);await cloudPrepared(api);
    assert.equal(api.getDirectTransportPlanKey(),clear);
    assert.equal(f.codes.slice(before).filter(code=>code.includes('struct DirectSkyQuery')).length,0);
    assert.equal(api.publishCloudTransport(),true);assert.equal(JSON.parse(api.getDirectTransportPlanKey()).recordStride,16);
    assert.equal(api.pipelines.directSolarAirBody,undefined);
  }finally{await api.stopCompilation();}
});
test('surface query capability requires the shared sky plan and a strict boolean',async()=>{
  const f=await realSourceSession();
  for(const options of [{...defaults,primarySolarQueries:1},{...defaults,primarySkyQueries:false,primarySolarQueries:true}])
    await assert.rejects(f.create(options),/Primary solar queries/);
});
test('clear shared pool reuses body and character pipelines and cloud upgrade retains the canonical plan',async()=>{
  for(const lineLighting of [false,true]){
    const f=await realSourceSession(),plans=capturePlans(f),api=await f.create({...defaults,primarySolarQueries:true,localShadowQueries:true,lineLighting});
    try{
      const key=api.getDirectTransportPlanKey(),plan=JSON.parse(key);
      assert.equal(plan.recordStride,464);assert.equal(plan.stages.length,lineLighting?59:19);
      for(const id of ['directSkySunBody','directSolarAirBody','directShadowBody','directSunShadowBody'])
        assert.equal(api.pipelines[id],api.pipelines.directSkyViewBody,id);
      assert.equal(api.pipelines.directSunShadowCharacter,api.pipelines.directShadowCharacter);
      assert.equal(f.codes.filter(code=>code.includes('struct DirectSkyQuery')).length,13);
      api.createDirectTransportResources(320,192);assert.equal(plans[0].stages.length,lineLighting?59:19);
      assert.equal(typeof plans[0].resolveDispatchDepths,'function');
      const hard=plans[0].resolveDispatchDepths(0),soft=plans[0].resolveDispatchDepths(2);
      assert.equal(hard.length,plan.stages.length);assert.equal(soft.length,plan.stages.length);
      const sun=plan.stages.findIndex(s=>s[0]==='directSunShadowBody');
      assert.equal(hard[sun],1);assert.equal(soft[sun],10);
      assert.equal(plans[0].resolveDispatchDepths(NaN),null);
      assert.deepEqual(Array.from(plans[0].optionalStageIds),['directShadowBody','directShadowCharacter']);
      const inactive=plans[0].resolveDispatchMask({headlampIntensity:0,lineCount:0});
      assert.equal(inactive.filter(v=>!v).length,lineLighting?27:3);
      assert.equal(inactive[plan.stages.findIndex(s=>s[0]==='directLighting')],true);
      api.setCloudTransportDemand(true);await cloudPrepared(api);
      assert.equal(api.getDirectTransportPlanKey(),key);assert.equal(api.publishCloudTransport(),true);
      const cloud=JSON.parse(api.getDirectTransportPlanKey());assert.equal(cloud.recordStride,16);assert.equal(cloud.stages.length,5);
      api.createDirectTransportResources(320,192);assert.equal(plans[1].recordStride,16);
      assert.equal(plans[1].resolveDispatchDepths,undefined);
      assert.equal(plans[1].resolveDispatchMask,undefined);
    }finally{await api.stopCompilation();}
  }
});
