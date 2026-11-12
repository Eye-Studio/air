import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const runner=fileURLToPath(new URL('../tools/rocket-rhi-frame-gpu.mjs',import.meta.url));
function rejected(values){
  const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('AIR_'))delete env[key];Object.assign(env,values);
  const result=spawnSync(process.execPath,[runner,'unused-dawn','unused-output','unused-source','https://localhost:4173/','child'],
    {env,encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(result.error,undefined);assert.equal(result.status,1);assert.ok(!result.stderr.includes('ERR_MODULE_NOT_FOUND'));
  return result.stderr;
}
test('point-pair RHI candidate rejects incomplete and overlapping protocols before GPU work',()=>{
  assert.match(rejected({AIR_ROCKET_POINT_PAIR_ELISION:'1'}),/Point-pair parent elision requires isolated complete-frame qualification/);
  const base={AIR_ROCKET_POINT_PAIR_ELISION:'1',AIR_ROCKET_ATMOSPHERE_FRAME_PAIR:'1'};
  assert.match(rejected({...base,AIR_ATMOSPHERE_QUERY_COUNTERS:'1'}),/Point-pair parent elision requires isolated complete-frame qualification/);
  assert.match(rejected({...base,AIR_ATMOSPHERE_QUADRATURE_REUSE:'1'}),/Point-pair parent elision requires isolated complete-frame qualification/);
  assert.match(rejected({...base,AIR_ROCKET_SKY_ZERO:'1'}),/Point-pair parent elision requires isolated complete-frame qualification/);
  assert.match(rejected({...base,AIR_ROCKET_ATMOSPHERE_BUDGET:'1',AIR_RELIEF_ACTOR_CONTEXT:'1'}),/Point-pair parent elision requires isolated complete-frame qualification/);
});
test('point-pair flag accepts no nonboolean value',()=>{
  assert.match(rejected({AIR_ROCKET_POINT_PAIR_ELISION:'yes'}),/AssertionError/);
  assert.match(rejected({AIR_ROCKET_POINT_PAIR_ATMOSPHERE_ONLY:'yes'}),/AssertionError/);
  assert.match(rejected({AIR_ROCKET_POINT_PAIR_ATMOSPHERE_ONLY:'1'}),/Atmosphere-only selection requires point-pair elision/);
  assert.match(rejected({AIR_ROCKET_PAIR_CLOCKS:'yes'}),/AssertionError/);
  assert.match(rejected({AIR_ROCKET_PAIR_CLOCKS:'1'}),/Clock correlation requires explicit point-pair diagnostic protocol/);
  assert.match(rejected({AIR_ROCKET_CLOCK_STATES:'failed-controls-v1'}),/Reduced clock states require clock diagnostics and Sun sweep/);
  assert.match(rejected({AIR_ROCKET_CLOCK_STATES:'all'}),/AssertionError/);
});
