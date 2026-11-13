import test from 'node:test';
import assert from 'node:assert/strict';
import {requireAtmosphereBudgetModule as admit} from '../tools/helpers/atmosphere-budget-admission.mjs';
test('requested budget refuses absent or malformed source module',()=>{
  for(const scope of [undefined,{}, {EngineAtmosphereQueryBudget:{}},
    {EngineAtmosphereQueryBudget:{build:true}}])assert.throws(()=>admit(scope,true),/unsupported/);
  assert.doesNotThrow(()=>admit({},false));
  assert.doesNotThrow(()=>admit({EngineAtmosphereQueryBudget:{build(){}}},true));
  assert.throws(()=>admit({},1),/Explicit/);
});
