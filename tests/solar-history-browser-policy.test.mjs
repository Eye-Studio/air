import test from 'node:test';
import assert from 'node:assert/strict';
import {shouldRequestSolarHistory as requested} from '../env/browser/solar-history-policy.mjs';
test('browser trial is explicit, local, unique and dry Rocket-only',()=>{
 const base={hostname:'localhost',search:'?framePerf=1&solarHistory=1',rocketMission:true,water:false,orbital:false,transmission:false};
 assert.equal(requested(base),true);
 for(const change of [{hostname:'airengine.tech'},{search:''},{search:'?framePerf=1&solarHistory=1&solarHistory=1'},
  {search:'?framePerf=1&framePerf=1&solarHistory=1'},{rocketMission:false},{water:true},{orbital:true},{transmission:true}])
  assert.equal(requested({...base,...change}),false);
});
