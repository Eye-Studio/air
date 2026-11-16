import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('real v4 root hoist preserves432 results and detects truncated-ray control',async()=>{
  const zip=await readFile(new URL('../docs/evidence/relief-window-separation-gpu-20261116.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zip),'c7beb93705a996832e973f375fe117e4f3f35dd8642c80204716e8f0b0630b58');
  const files=unzipSync(zip),root='relief-window-separation-gpu-20261116-v2/';
  const b=path=>Buffer.from(files[root+path]),json=path=>JSON.parse(b(path));
  assert.equal(json('owner.json').passed,true);
  const report=json('probe/report.json');assert.equal(report.passed,true);assert.equal(report.count,432);
  for(const[name,pin]of Object.entries(report.pins)){
    assert.equal(b('probe/'+name).length,pin.bytes);assert.equal(sha(b('probe/'+name)),pin.sha256);
  }
  assert.equal(b('probe/logical.bin').readFloatLE(0),4);
  const canonical=b('probe/canonical.bin'),candidate=b('probe/candidate.bin'),control=b('probe/control.bin');
  assert.deepEqual(candidate,canonical);assert.equal(canonical.length,432*16);
  let positive=0,misses=0,changed=0;
  for(let i=0;i<432;i++){
    const at=i*16,v=canonical.readFloatLE(at);assert.ok(Number.isFinite(v));
    assert.equal(canonical.readFloatLE(at+12),1);
    if(v>=0)positive++;else{assert.equal(v,-1);misses++;}
    if(control.readUInt32LE(at)!==canonical.readUInt32LE(at))changed++;
  }
  assert.equal(positive,144);assert.equal(misses,288);assert.equal(changed,144);
  for(const name of ['canonical','candidate','control']){
    const d=json(`probe/${name}-diagnostics.json`);assert.deepEqual(d.errors,[]);
    assert.ok(d.diagnostics.every(x=>x.type!=='error'));
  }
  const failed=JSON.parse(Buffer.from(files['relief-window-separation-gpu-20261116/owner.json']));
  assert.equal(failed.passed,false);assert.equal(failed.deadlineExpired,false);
});
