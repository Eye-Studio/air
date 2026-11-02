import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const {window,ray,manifest}=await loadRayTransport('direct');
const selector=window.EngineWgslModuleSelector;
const build=window.EngineAerialField.build;
const modules=[];
for(const lineLighting of [false,true]) {
  const source=manifest.buildRayPassWGSL(ray,'atmosphere',{maxSpheres:32,
    worldGeometry:true,primaryWater:false,globalRelief:true,cloudTransport:false,
    primarySkyDeferred:false,pruneStageFunctions:false,lineLighting});
  const baseline=build(source);
  test('full aerial source remains byte-identical, lines='+lineLighting,()=>{
    assert.deepEqual(build(source,{reliefSourceCapability:'full'}),baseline);
  });
  for(const capability of ['single-point-v3','point-pair-v3-v4']) {
    const specialized=build(source,{reliefSourceCapability:capability});
    const transform=capability==='single-point-v3'
      ? window.EngineSinglePointReliefSource.specializeSinglePointReliefSource
      : window.EnginePointPairReliefSource.specializePointPairReliefSource;
    test(capability+' aerial uses the SAME admitted transform, lines='+lineLighting,()=>{
      for(const kind of ['producer','resolve']) {
        assert.equal(specialized[kind],transform(baseline[kind],selector.functionRange));
        assert.equal(selector.functionRange(specialized[kind],'integrateAtmosphereSegment').text,
          selector.functionRange(baseline[kind],'integrateAtmosphereSegment').text);
        assert.equal(selector.functionRange(specialized[kind],kind==='producer'?'aerialFieldMain':'atmosphereMain').text,
          selector.functionRange(baseline[kind],kind==='producer'?'aerialFieldMain':'atmosphereMain').text);
      }
    });
    for(const [kind,entry] of [['producer','aerialFieldMain'],['resolve','atmosphereMain']])
      modules.push(specialized[kind],selector.selectStageModuleSource(specialized[kind],entry));
  }
  test('aerial source capability rejects unsupported or missing geometry, lines='+lineLighting,()=>{
    for(const capability of ['overview-v1','parent-fine-v1','',null,1])
      assert.throws(()=>build(source,{reliefSourceCapability:capability}),/capability/);
    const noRelief=manifest.buildRayPassWGSL(ray,'atmosphere',{maxSpheres:32,
      worldGeometry:true,primaryWater:false,globalRelief:false,cloudTransport:false,
      primarySkyDeferred:false,pruneStageFunctions:false,lineLighting});
    assert.throws(()=>build(noRelief,{reliefSourceCapability:'single-point-v3'}),/requires global relief/);
  });
}
const validator=process.env.AIR_WGSL_VALIDATOR||fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('sixteen complete/pruned cohort modules pass actual Naga, not pipelines',{skip:!existsSync(validator)},()=>{
  assert.equal(modules.length,16);
  for(const source of modules) {
    const result=spawnSync(validator,[],{input:source,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,0,result.stdout+result.stderr);
  }
});
