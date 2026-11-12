import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
test('finite-angle RHI rejects malformed and overlapping protocols before GPU work',()=>{
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('AIR_')));
  for(const flags of [
    {AIR_ROCKET_FINITE_ANGLES_RHI:'yes'},
    {AIR_ROCKET_FINITE_ANGLES_RHI:'1'},
    {AIR_ROCKET_FINITE_ANGLES_RHI:'1',AIR_ROCKET_POINT_PAIR_ELISION:'1'},
    {AIR_ROCKET_FINITE_ANGLES_RHI:'1',AIR_ROCKET_POINT_PAIR_ELISION:'1',AIR_ROCKET_POINT_PAIR_ATMOSPHERE_ONLY:'1',AIR_ROCKET_TERRAIN_FIRST_SUN:'1'},
  ]){
    const r=spawnSync(process.execPath,['tools/rocket-rhi-frame-gpu.mjs','missing-dawn','unused-output','missing-source','https://localhost:4173','child'],
      {env:{...env,...flags},encoding:'utf8',timeout:15000,windowsHide:true});
    assert.equal(r.status,1);assert.ok(r.stderr.includes('AssertionError'));
  }
});
