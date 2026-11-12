import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {localEmitterExecutionCases,HEADLAMP_QUERY_BOUNDARY_METHODS} from '../tools/helpers/local-emitter-execution.mjs';
import {validateLocalEmitterAbsenceUniforms} from '../shaders/webgpu/local-emitter-absence-source.mjs';

test('absence GPU cases cover uploaded zero/threshold/negative intensity across methods with no live sources',()=>{
  const cases=localEmitterExecutionCases({absenceOnly:true});
  assert.equal(cases.length,27);assert.equal(new Set(cases.map(c=>c[0])).size,27);
  for(const method of HEADLAMP_QUERY_BOUNDARY_METHODS)for(const intensity of [0,Math.fround(.001),-1]){
    assert.ok(cases.some(c=>c[1]===intensity&&c[4]===method));
  }
  for(const [,playerLightIntensity,lineLightCount]of cases)
    assert.equal(validateLocalEmitterAbsenceUniforms({headlamp:false,lineLights:false},{playerLightIntensity,lineLightCount}),true);
  assert.equal(localEmitterExecutionCases().length,10);
  assert.throws(()=>localEmitterExecutionCases({absenceOnly:true,methodBoundaries:true}));
  assert.throws(()=>localEmitterExecutionCases({absenceOnly:true,headlampBoundaries:true}));
});

test('absence mode rejects overlapping transforms before output or GPU allocation',()=>{
  for(const overrides of [{AIR_LOCAL_EMITTER_EXECUTION:'0'},{AIR_LOCAL_VISIBILITY_LOOP:'1'},
    {AIR_LOCAL_SHADOW_METHOD:'3'},{AIR_HEADLAMP_QUERY_LOOP:'1'}]){
    const env={...process.env,AIR_LOCAL_EMITTER_ABSENCE:'1',AIR_LOCAL_EMITTER_EXECUTION:'1',
      AIR_LOCAL_EMITTER_KIND:'direct',AIR_HEADLAMP_QUERY_LOOP:'0',AIR_LOCAL_VISIBILITY_LOOP:'0'};
    delete env.AIR_LOCAL_SHADOW_METHOD;Object.assign(env,overrides);
    const result=spawnSync(process.execPath,['tools/lighting-leaf-compile-gpu.mjs',
      'missing-dawn','missing-output','missing-root','child'],{env,encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(result.status,1);assert.match(result.stderr,/Emitter absence requires isolated execution/);
    assert.doesNotMatch(result.stderr,/ENOENT/);
  }
});
