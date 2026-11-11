import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const runner=fileURLToPath(new URL('../tools/local-shadow-method-rhi-gpu.mjs',import.meta.url));
function reject(values){
  const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('AIR_'))delete env[k];Object.assign(env,values);
  const r=spawnSync(process.execPath,[runner,'unused','unused','unused','child'],{env,windowsHide:true,encoding:'utf8',timeout:10000});
  assert.equal(r.error,undefined);assert.equal(r.status,1);assert.ok(!r.stderr.includes('ERR_MODULE_NOT_FOUND'));return r.stderr;
}
test('full-RHI loop flag rejects malformed/non-shared/overlapping protocols before loading fixtures',()=>{
  assert.match(reject({AIR_LOCAL_VISIBILITY_LOOP_RHI:'yes'}),/AssertionError/);
  assert.match(reject({AIR_LOCAL_VISIBILITY_LOOP_RHI:'1'}),/isolated same-RHI/);
  const base={AIR_LOCAL_VISIBILITY_LOOP_RHI:'1',AIR_LOCAL_SHADOW_ONE_RHI:'1'};
  assert.match(reject({...base,AIR_CHARACTER_SHADOW_PACKED_READ:'1'}),/isolated same-RHI/);
  assert.match(reject({...base,AIR_CHARACTER_ROOT_UNIFORM:'1'}),/isolated same-RHI/);
});
