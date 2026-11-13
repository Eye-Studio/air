import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
test('diagnostic query budgets reject invalid or unscoped requests before GPU/output creation',()=>{
 const out=join(tmpdir(),'air-budget-must-not-exist-'+process.pid);
 for(const [budget,scoped]of [['0',true],['129',true],['NaN',true],['32',false]]){
  const env={...process.env,AIR_RELIEF_QUERY_BUDGET:budget,AIR_RELIEF_CANONICAL_GRAPH:'1',
   AIR_RELIEF_PORTABLE_ANGLES:'1',AIR_RELIEF_TIGHT_SMOOTHSTEP:scoped?'1':'0',AIR_RELIEF_FINITE_PARENT:scoped?'1':'0',
   AIR_RELIEF_WAVEFRONT:'1',AIR_RELIEF_CANONICAL_RAY_DIAGNOSTIC:'1'};
  const r=spawnSync(process.execPath,['tools/relief-split-gpu.mjs','unused-dawn',out,'child'],{env,encoding:'utf8',windowsHide:true,timeout:10000});
  assert.ifError(r.error);assert.notEqual(r.status,0);assert.match(r.stderr,/diagnostic query budget|diagnostic budget requires/);
  assert.equal(existsSync(out),false);
 }
});
