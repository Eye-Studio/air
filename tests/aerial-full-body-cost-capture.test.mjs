import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {evaluateFullBodyAerialCost} from '../tools/aerial-full-body-cost-evidence.mjs';
import {verifyAerialVolumeRhi} from '../tools/verify-aerial-volume-rhi.mjs';
import {AERIAL_HDR_STATES} from '../tools/verify-aerial-rgb-rhi.mjs';
import {compareAerialDisplayBytes} from '../tools/aerial-rgb-cost-evidence.mjs';

test('full-body capture preserves ground gains and whole-trial safety rejection',async()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/aerial-full-body-cost-20261113/capture.zip',import.meta.url)));
  const read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
  const json=name=>JSON.parse(Buffer.from(files[name]));
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const result=evaluateFullBodyAerialCost(json('probe/aerial-rgb-cost.json'));
  assert.deepEqual(result,json('cost-verification.json'));
  assert.equal(result.costAccepted,false);
  const ground=result.result.states.filter(s=>s.name.endsWith('ground'));
  assert.equal(ground.length,4);assert.ok(ground.every(s=>s.active&&s.safe&&s.candidate.medianMs<s.canonical.medianMs));
  assert.ok(result.result.states.filter(s=>!s.active).some(s=>!s.safe));
  const quality=await verifyAerialVolumeRhi(read,{phase:'cost',transport:'demand'});
  assert.equal(quality.accepted,true);
  for(const name of AERIAL_HDR_STATES)assert.equal(compareAerialDisplayBytes(
    await read('probe/aerial-cost-image-0-'+name+'.rgba'),await read('probe/aerial-cost-image-1-'+name+'.rgba')).accepted,true);
  const path='tools/helpers/aerial-full-body-cost-policy.mjs';
  assert.equal(Buffer.from(files['probe/source-tools__helpers__aerial-full-body-cost-policy.mjs']).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
