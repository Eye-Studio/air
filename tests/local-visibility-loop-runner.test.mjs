import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const runner=fileURLToPath(new URL('../tools/lighting-leaf-compile-gpu.mjs',import.meta.url));
function reject(values){
  const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('AIR_'))delete env[key];Object.assign(env,values);
  const r=spawnSync(process.execPath,[runner,'unused-dawn','unused-output','unused-root','child'],
    {env,encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.error,undefined);assert.equal(r.status,1);
  assert.ok(!r.stderr.includes('ERR_MODULE_NOT_FOUND'));return r.stderr;
}

test('visibility loop GPU runner rejects nonboolean, nonexecution and overlapping candidates before work',()=>{
  assert.match(reject({AIR_LOCAL_VISIBILITY_LOOP:'yes'}),/AssertionError/);
  assert.match(reject({AIR_LOCAL_VISIBILITY_LOOP:'1'}),/requires isolated dry execution/);
  const base={AIR_LOCAL_VISIBILITY_LOOP:'1',AIR_LOCAL_EMITTER_EXECUTION:'1'};
  assert.match(reject({...base,AIR_LOCAL_EMITTER_WET:'1'}),/requires isolated dry execution/);
  assert.match(reject({...base,AIR_LOCAL_SHADOW_METHOD:'3'}),/requires isolated dry execution/);
});
