import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('retains exact v3/v4 GPU roots and trace samples with positive controls',async()=>{
  const bytes=await readFile(new URL('../docs/evidence/point-pair-v3-fast-path-gpu-20261116.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(bytes),'df5c03b8abc4d8947e8fc567b09eac59963992b00604de23995bbb7c7cbf8e3a');
  const files=unzipSync(bytes),root='point-pair-v3-fast-path-gpu-20261116/';
  const b=name=>Buffer.from(files[root+name]),json=name=>JSON.parse(b(name));
  const owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(report.passed,true);
  for(const[name,pin]of Object.entries(report.pins)){
    const data=b('probe/'+name);assert.equal(data.length,pin.bytes);assert.equal(sha(data),pin.sha256);
  }
  assert.deepEqual(report.results.map(row=>row.version),[3,4]);
  for(const row of report.results){
    const prefix=`probe/v${row.version}-`,a=b(prefix+'canonical.bin'),candidate=b(prefix+'candidate.bin'),control=b(prefix+'control.bin');
    assert.deepEqual(a,candidate);assert.equal(a.length,432*32);
    let positive=0,misses=0,changed=0;
    for(let offset=0;offset<a.length;offset+=32){
      const value=a.readFloatLE(offset);if(value>=0)positive++;else{assert.equal(value,-1);misses++;}
      for(let k=0;k<8;k++)assert.ok(Number.isFinite(a.readFloatLE(offset+k*4)));
      if(a.readUInt32LE(offset)!==control.readUInt32LE(offset))changed++;
    }
    assert.deepEqual([positive,misses,changed],[144,288,144]);
    assert.deepEqual([row.positive,row.misses,row.controlChanged],[positive,misses,changed]);
    for(const role of ['canonical','candidate','control'])assert.deepEqual(json(prefix+role+'-diagnostics.json'),{errors:[],diagnostics:[]});
  }
});
