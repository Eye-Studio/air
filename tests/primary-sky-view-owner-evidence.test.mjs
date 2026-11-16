import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('retains actual two-view two-frame storage/uniform lifecycle receipt',async()=>{
  const bytes=await readFile(new URL('../docs/evidence/primary-sky-view-owner-gpu-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    'e622b243613c5263fec88f207b84c729645ce422b853541c7e29055195c5a553');
  const files=unzipSync(bytes),json=n=>JSON.parse(Buffer.from(files[n]));
  const owner=json('primary-sky-view-owner-gpu-20261116/owner.json');
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);assert.equal(owner.code,0);
  const report=json('primary-sky-view-owner-gpu-20261116/probe/report.json');
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.snapshots,[
    {frame:0,slot:0,actual:[1,2,0,.25]}, {frame:0,slot:1,actual:[1,3,1,.25]},
    {frame:1,slot:0,actual:[2,2,10,.25]}, {frame:1,slot:1,actual:[2,3,11,.25]},
  ]);
  assert.match(report.scope,/Synthetic GPU/);assert.match(report.scope,/not optical image or performance/);
  assert.ok(files['primary-sky-view-owner.mjs']);assert.ok(files['primary-sky-view-owner-gpu.mjs']);
});
