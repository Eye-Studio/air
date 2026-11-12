import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {HEADLAMP_QUERY_BOUNDARY_METHODS,localEmitterExecutionCases} from '../tools/helpers/local-emitter-execution.mjs';

test('headlamp probe adds independent clear/blocked cases at every exact method boundary',()=>{
  const base=localEmitterExecutionCases(),cases=localEmitterExecutionCases({headlampBoundaries:true});
  assert.equal(base.length,10);
  assert.deepEqual(cases.slice(0,base.length),base);
  assert.equal(cases.length,28);
  assert.ok(Object.isFrozen(HEADLAMP_QUERY_BOUNDARY_METHODS));
  assert.ok(HEADLAMP_QUERY_BOUNDARY_METHODS.every(m=>Math.fround(m)===m));
  assert.ok(HEADLAMP_QUERY_BOUNDARY_METHODS.includes(2.499999761581421));
  for(const method of HEADLAMP_QUERY_BOUNDARY_METHODS)for(const blocked of [0,1]){
    assert.deepEqual(cases.find(c=>c[0]===`headlamp-method-${method}-${blocked}`),
      [`headlamp-method-${method}-${blocked}`,2,0,blocked,method,1]);
  }
  assert.equal(new Set(cases.map(c=>c[0])).size,cases.length);
  assert.equal(localEmitterExecutionCases({methodBoundaries:true}).length,18);
  assert.throws(()=>localEmitterExecutionCases({headlampBoundaries:1}));
});

test('headlamp GPU mode rejects missing execution or overlapping transforms before output creation',()=>{
  for(const overrides of [
    {AIR_LOCAL_EMITTER_EXECUTION:'0'},
    {AIR_LOCAL_VISIBILITY_LOOP:'1'},
    {AIR_LOCAL_SHADOW_METHOD:'3'},
  ]){
    const env={...process.env,AIR_HEADLAMP_QUERY_LOOP:'1',AIR_LOCAL_EMITTER_EXECUTION:'1',
      AIR_LOCAL_EMITTER_KIND:'direct',AIR_LOCAL_VISIBILITY_LOOP:'0'};
    delete env.AIR_LOCAL_SHADOW_METHOD;
    Object.assign(env,overrides);
    const result=spawnSync(process.execPath,['tools/lighting-leaf-compile-gpu.mjs',
      'missing-dawn','missing-output','missing-root','child'],{env,encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(result.status,1);
    assert.match(result.stderr,/Headlamp query loop requires isolated execution/);
    assert.doesNotMatch(result.stderr,/ENOENT/);
  }
});
