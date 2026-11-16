import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('retains failed setup and bounded baseline compile timeout without frame acceptance', async()=>{
  const bytes=await readFile(new URL('../docs/evidence/direct-emitter-batch-startup-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    'b4884c13ff723c156f2f0fa8b7dcb82f219f8bcddaf3592d78455a82058f281d');
  const files=unzipSync(bytes),root='direct-emitter-batch-cost-20261116-v3/';
  const json=path=>JSON.parse(new TextDecoder().decode(files[root+path]));
  const owner=json('owner.json');
  assert.equal(owner.passed,false);assert.equal(owner.deadlineExpired,true);
  assert.equal(owner.killError,null);assert.equal(owner.signal,'SIGKILL');
  assert.ok(owner.elapsedMs>=300000&&owner.elapsedMs<310000);
  assert.deepEqual(json('probe/progress.json'),{phase:'compile',label:'baseline-directLighting'});
  const compiles=json('probe/compiles.json');
  assert.deepEqual(compiles.map(x=>x.label),['primary-trace','baseline-directPrepare']);
  assert.ok(compiles.every(x=>Number.isFinite(x.ms)&&x.ms>0));
  assert.equal(files[root+'probe/records.json'],undefined);
  assert.equal(files[root+'probe/report.json'],undefined);
});
