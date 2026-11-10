import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createDofCoverageSources} from '../tools/ordinary-dof-coverage-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/ordinary-dof-coverage-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'0d84857b84220eef0e306a35040ec7b74261d29367a4ddacdd76c0fc05444fca');
const files=unzipSync(archive),read=async name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};

async function verify(read){
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.results.length,12);
  for(const [name,pin]of Object.entries(report.pins)){
    assert.match(name,/^[\w.-]+$/);const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const sources=await createDofCoverageSources();
  for(const name of ['before','after'])assert.equal((await read('probe/'+name+'.wgsl')).toString(),sources[name]);
  assert.equal(sha(await read('probe/before-gather.wgsl')),'76c15c35966f25abe15d3b9d4f541a597d96a9ab38c7d863370ded431ef7af1f');
  assert.equal((await read('probe/after-gather.wgsl')).toString(),sources.gather);
  let fixed=0,finiteExact=0;
  for(const method of [1,2,3])for(const rejected of [false,true])for(const infinite of [false,true]){
    const name=`method${method}-${rejected?'rejected':'admitted'}-${infinite?'infinite':'finite'}`;
    const expectedFrame=new Float32Array([0,0,0,method,0,1,0,0,8,rejected?.25:1000000,0,0,
      infinite?Infinity:432,infinite?Infinity:432,infinite?Infinity:432,0]);
    assert.ok((await read('probe/'+name+'-frame.bin')).equals(Buffer.from(expectedFrame.buffer)));
    const before=await read('probe/'+name+'-before.bin'),after=await read('probe/'+name+'-after.bin');
    assert.equal(before.length,32);assert.equal(after.length,32);
    const at=(bytes,i)=>bytes.readFloatLE(i*4),count=method===1?4:method===2?2:17;
    assert.equal(at(before,3),count);assert.equal(at(after,3),rejected?1:count);
    if(!infinite){assert.ok(before.subarray(0,12).equals(after.subarray(0,12)));finiteExact++;}
    if(rejected){
      for(let i=0;i<3;i++)assert.equal(at(after,i),2);
      if(infinite){for(let i=0;i<3;i++)assert.ok(Number.isNaN(at(before,i)));assert.equal(at(before,4),0);fixed++;}
    }
    if(infinite&&!rejected){for(let i=0;i<3;i++)assert.equal(at(after,i),Infinity);}
    for(let i=4;i<8;i++)assert.ok(Number.isFinite(at(after,i))&&at(after,i)>0);
    const result=report.results.find(r=>r.name===name);assert.deepEqual(result,{name,method,rejected,infinite,
      beforeFetches:count,afterFetches:rejected?1:count,beforeBlack:at(before,4)===0,afterBlack:false});
  }
  assert.equal(fixed,3);assert.equal(finiteExact,6);
}

test('all three actual ordinary DOF methods reject nonfinite zero-coverage taps without black output',async()=>verify(read));

test('rehashed black output cannot replace the guarded GPU result',async()=>{
  const key='method3-rejected-infinite-after.bin',bytes=Buffer.from(await read('probe/'+key));bytes.writeFloatLE(0,0);
  const report=JSON.parse(await read('probe/report.json'));report.pins[key]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verify(name=>name==='probe/'+key?bytes:name==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(name)),
    error=>error.name==='AssertionError');
});
