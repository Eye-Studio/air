import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {makeCases,policies,verifyRaw} from '../tools/exposure-dark-empty-gpu.mjs';
import {createExposureMeterWGSL} from '../shaders/webgpu/exposure-meter.mjs';

const root=new URL('../docs/evidence/exposure-dark-empty-20261111/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',root),'utf8'));
const zip=readFileSync(new URL('gpu.zip',root)),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const expectedSha='52bbfbfbaef8c05243061f56a8fc460c6f6ca5efc2566cb1694ccb8bd7a0e1df';
assert.equal(zip.length,12569);assert.equal(sha(zip),expectedSha);
assert.deepEqual(manifest.archive,{file:'gpu.zip',bytes:12569,sha256:expectedSha});
const files=unzipSync(zip),prefix=manifest.captureFolder+'/';
const read=name=>{assert.ok(files[prefix+name],name);return Buffer.from(files[prefix+name]);};

function authenticate(get) {
  assert.equal(Object.keys(manifest.files).length,40);
  assert.deepEqual(Object.keys(files).filter(name=>!name.endsWith('/')).sort(),Object.keys(manifest.files).map(name=>prefix+name).sort());
  for(const [name,pin]of Object.entries(manifest.files)){
    const bytes=get(name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
  }
  const report=JSON.parse(get('report.json')),start=JSON.parse(get('owner-start.json'));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.owner.pid,25264);
  assert.equal(report.owner.terminal,true);assert.equal(start.pid,25264);assert.equal(start.startedAt,report.owner.startedAt);
  const elapsed=Date.parse(report.owner.finishedAt)-Date.parse(report.owner.startedAt);
  assert.ok(elapsed>0&&elapsed<90000);
  assert.deepEqual(report.lifecycle,{allocated:3,destroyed:3,deviceDestroyed:true,deviceLostResolved:true,
    queueCompleted:true,validationPopped:true,loss:{reason:'destroyed',message:'device was destroyed'}});
  assert.equal(report.adapter.device,'nvidia-geforce-rtx-3060-ti');
  assert.equal(report.source.path,'shaders/webgpu/exposure-meter.mjs');
  assert.equal(report.source.sha256,manifest.sourceIdentity.capturedSha256);
  assert.equal(report.source.sha256,'b7da906b36ba59e9137c65d60498a40c4d789918de15a5bdc98e852740faf994');
  const currentSource=readFileSync(new URL('../shaders/webgpu/exposure-meter.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
  assert.equal(sha(currentSource),'35881b86a133ec4018bcf8100be015d2f6ec2792f8fdc9fd155d6418757c26ed');
  assert.equal(sha(currentSource),manifest.sourceIdentity.normalizedLFSha256);
  const cases=makeCases();assert.equal(report.inputs.length,8);assert.equal(report.records.length,24);assert.equal(report.policies.length,3);
  for(const c of cases){
    const input=report.inputs.find(row=>row.name===c.name);assert.ok(input);
    assert.equal(input.file,'input-'+c.name+'.f32.bin');
    const bytes=get(input.file);assert.deepEqual(bytes,Buffer.from(c.data.buffer),'Exact input bits, including NaNs');
    assert.equal(input.sha256,sha(bytes));assert.equal(input.bytes,4096);
    assert.equal(input.nanRGB,c.data.filter((v,i)=>i%4!==3&&Number.isNaN(v)).length);
    assert.deepEqual([input.width,input.height,input.format],[16,16,'rgba32float']);
  }
  for(const [index,policy]of policies.entries()){
    const code=get(policy.name+'.wgsl');assert.equal(code.toString(),createExposureMeterWGSL(policy));
    assert.deepEqual(report.policies[index],{...policy,wgslSha256:sha(code)});
    assert.deepEqual(JSON.parse(get(policy.name+'-compilation.json')),[]);
    for(const c of cases){
      const record=report.records.find(row=>row.name===c.name&&row.policy===policy.name);assert.ok(record);
      assert.equal(record.file,policy.name+'-'+c.name+'.bin');assert.equal(record.passed,true);
      const raw=get(record.file);assert.equal(raw.length,32);assert.equal(record.sha256,sha(raw));
      const checked=verifyRaw(c.name,policy,raw,policy.classifyDarkEmpty?get('protected-'+c.name+'.bin'):undefined);
      for(const [key,value]of Object.entries(checked))assert.deepEqual(record[key],value,key+' rederived from raw');
    }
  }
  return report;
}

test('actual owner25264 archive, source policies, input bits and24raw reductions authenticate offline',()=>{
  const report=authenticate(read),current=name=>report.records.find(row=>row.name===name&&row.policy==='darkEmpty').decoded;
  assert.deepEqual(current('allblack'),{luminance:1e-4,samples:0,darkSamples:256,darkEmpty:true});
  assert.deepEqual(current('subthreshold'),current('allblack'));
  assert.equal(current('allNaN'),null);assert.equal(current('mixedinvalidblack'),null);
  assert.equal(current('onewholelitquarter').samples,64);assert.ok(Math.abs(current('onewholelitquarter').luminance-.3)<1e-7);
  assert.equal(current('threshold').samples,256);
});
test('archive verification rejects invented raw markers, input NaNs and owner success',()=>{
  for(const name of ['darkEmpty-allblack.bin','input-allNaN.f32.bin','report.json'])assert.throws(()=>authenticate(key=>{
    const bytes=read(key);if(key===name)bytes[0]^=1;return bytes;
  }));
});
