import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {primaryNormalPrefixGpuFixture} from '../tools/primary-normal-prefix-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=readFileSync(new URL('../docs/evidence/primary-normal-prefix-gpu-20261116-v2.zip',import.meta.url));
assert.equal(bytes.length,110037);
assert.equal(sha(bytes),'60a9be5c381c198c2d941cf5ca80a09cd1eaeb541533335a093c0598fa3b27fb');
const files=unzipSync(bytes),manifest=JSON.parse(Buffer.from(files['manifest.json']));
assert.equal(manifest.version,2);
const data=await primaryNormalPrefixGpuFixture();
const derived={
  'run/probe/field.bin':{kind:'authenticated-frustum-field',bytes:data.field},
  'run/probe/hierarchy.bin':{kind:'rebuild-height-envelope-packet',bytes:data.fixture.packet},
};
const read=name=>{
  const ref=manifest.paths[name];assert.ok(ref,name);
  if(ref.derivation)assert.equal(ref.derivation,derived[name]?.kind);
  const b=ref.derivation?Buffer.from(derived[name].bytes):Buffer.from(files['blobs/'+ref.sha256]);
  assert.equal(b.length,ref.bytes);assert.equal(sha(b),ref.sha256);return b;
};
const json=name=>JSON.parse(read(name)),p='run/probe/',report=json(p+'report.json');

function verify(work,samples){
  assert.equal(work.length,19*96);assert.equal(samples.length,19*160);let channels=0;
  for(let i=0;i<19;i++){
    const at=i*96;assert.equal(work.readUInt32LE(at+64),2);
    assert.deepEqual([68,72,76].map(k=>work.readUInt32LE(at+k)),[0,0,0]);
    assert.deepEqual([80,84,88,92].map(k=>work.readUInt32LE(at+k)),[4,31,3,0]);
    assert.ok(work.readFloatLE(at)>0);
    for(let channel=0;channel<8;channel++){
      const lo=work.readFloatLE(at+channel*8),hi=work.readFloatLE(at+channel*8+4);
      assert.ok(Number.isFinite(lo)&&Number.isFinite(hi)&&lo<=hi);
      for(let k=0;k<5;k++){
        const value=samples.readFloatLE(i*160+k*32+channel*4);
        assert.ok(Number.isFinite(value)&&lo<=value&&value<=hi);channels++;
      }
    }
  }
  return channels;
}

test('actual 19-domain canonical GPU bounds enclose every separately captured original scalar channel',()=>{
  const owner=json('run/owner.json');assert.equal(owner.pid,12212);assert.equal(owner.code,0);
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.adapter.vendor,'nvidia');assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.resourcesDestroyed,9);assert.equal(report.runs.length,5);
  assert.deepEqual(report.policies,{canonicalGraph:true,tightSmoothstep:true,portableAngles:false,finiteParentLongitude:false,opaqueActorElision:false});
  const samples=read(p+'samples.bin'),first=read(p+'work-0.bin');
  for(let run=0;run<5;run++){
    const work=read(p+`work-${run}.bin`);assert.deepEqual(work,first);
    assert.equal(verify(work,samples),760);
    assert.deepEqual(report.runs[run],{contexts:19,bounded:19,unknown:0,enclosed:760,positiveInGpuModel:19});
  }
  const adapter=read(p+'reference-240.bin');assert.equal(adapter.length,19*240);
  for(let i=0;i<19;i++){
    assert.deepEqual(adapter.subarray(i*240,i*240+80),first.subarray(i*96,i*96+80));
    assert.deepEqual(adapter.subarray(i*240+80,(i+1)*240),samples.subarray(i*160,(i+1)*160));
  }
  for(const flag of ['gpuFieldCertified','clearanceCertified','ordinaryAccepted','fpsAccepted'])assert.equal(report[flag],false);
  const bad=Buffer.from(first);bad.writeFloatLE(samples.readFloatLE(0)+1,0);assert.throws(()=>verify(bad,samples));
  const incomplete=Buffer.from(first);incomplete.writeUInt32LE(0,64);assert.throws(()=>verify(incomplete,samples));
});

test('poisoned missing-camera control cannot publish any of the previously bounded intervals',()=>{
  const work=read(p+'missing-camera.bin');assert.equal(work.length,19*96);
  for(let i=0;i<19;i++){
    const at=i*96;assert.equal(work.readUInt32LE(at+64),0);
    for(let k=0;k<8;k++)assert.deepEqual([work.readFloatLE(at+k*8),work.readFloatLE(at+k*8+4)],[1,-1]);
    assert.deepEqual([80,84,88,92].map(k=>work.readUInt32LE(at+k)),[4,23,3,0]);
  }
  assert.deepEqual(report.missingCamera,{suppressed:19,opaque:0,unknown:0});
});

test('all uploaded bytes and executed shaders rebuild exactly; derived input hashes are not silently trusted',()=>{
  for(const [name,b] of Object.entries({field:data.field,uniform:data.uniform,input:data.fixture.input,hierarchy:data.fixture.packet})){
    assert.equal(report.inputs[name].sha256,sha(read(p+name+'.bin')));
    assert.equal(report.inputs[name].bytes,b.length);assert.deepEqual(read(p+name+'.bin'),b);
  }
  for(const [name,code] of Object.entries({...data.sources,reference:data.reference})){
    assert.equal(read(p+name+'.wgsl').toString(),code);
    assert.ok(!json(p+name+'-diagnostics.json').some(d=>d.type==='error'));
  }
  assert.equal(read(p+'original.wgsl').toString(),data.original);
  assert.deepEqual(json(p+'contexts.json'),data.contexts);
  for(let i=0;i<19;i++){
    const raw=read(p+'input.bin');
    assert.deepEqual([0,4,8].map(k=>raw.readFloatLE(i*96+k)),data.contexts[i].origin);
    assert.deepEqual([16,20,24].map(k=>raw.readFloatLE(i*96+k)),data.contexts[i].direction);
  }
});
