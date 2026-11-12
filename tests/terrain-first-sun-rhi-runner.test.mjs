import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('terrain-first runner rejects malformed or overlapping admission before GPU work',()=>{
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('AIR_')));
  for(const [flags,message]of [
    [{AIR_ROCKET_TERRAIN_FIRST_SUN:'yes'},'AssertionError'],
    [{AIR_ROCKET_TERRAIN_FIRST_SUN:'1'},'Terrain-first Sun requires isolated atmosphere pair protocol'],
    [{AIR_ROCKET_TERRAIN_FIRST_SUN:'1',AIR_ROCKET_POINT_PAIR_ELISION:'1'},'Terrain-first Sun requires isolated atmosphere pair protocol'],
  ]){
    const result=spawnSync(process.execPath,['tools/rocket-rhi-frame-gpu.mjs','missing-dawn','unused-output','missing-source','https://localhost:4173','child'],{env:{...env,...flags},encoding:'utf8',timeout:15000,windowsHide:true});
    assert.equal(result.status,1);assert.ok(result.stderr.includes(message),result.stderr);
  }
});
