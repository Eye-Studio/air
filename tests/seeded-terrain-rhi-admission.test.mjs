import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const tool=fileURLToPath(new URL('../tools/rocket-rhi-frame-gpu.mjs',import.meta.url));
function reject(flags,pattern){
  const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('AIR_'))delete env[k];
  const result=spawnSync(process.execPath,[tool,'missing-dawn','unused-output','missing-root','https://localhost:4196','child'],
    {env:{...env,...flags},encoding:'utf8',windowsHide:true,timeout:10000});
  assert.ifError(result.error);assert.equal(result.status,1);assert.match(result.stderr,pattern);
  assert.doesNotMatch(result.stderr,/ERR_MODULE_NOT_FOUND|fetch failed|ENOENT/);
}
test('seeded full-RHI QA requires real camera residency before file/network/GPU work',()=>{
  reject({AIR_SEEDED_TERRAIN_RHI:'1'},/actual camera residency/);
  reject({AIR_SEEDED_TERRAIN_RHI:'invalid'},/AssertionError/);
});
test('seeded full-RHI QA refuses other experimental sources and authority modes',()=>{
  for(const key of ['AIR_TERRAIN_PRIMARY_AUTHORITY','AIR_ATMOSPHERE_SOLAR_HISTORY_RHI','AIR_ROCKET_UI_LIGHTING'])
    reject({AIR_SEEDED_TERRAIN_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1',[key]:'1'},/Isolated seeded terrain probe/);
});
