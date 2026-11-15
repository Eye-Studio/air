import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildViewLodRayFixture,checkViewLodRays} from '../tools/helpers/view-lod-ray-fixture.mjs';
const zip=readFileSync(new URL('../docs/evidence/view-lod-roots-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'404b6cae8bcdbda97623b1e540042d45468b75db4857b67576ba1c54358a7ea3');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const f=await buildViewLodRayFixture(),report=json('probe/report.json');
test('actual view-ray archive rebuilds canonical source, uniforms and F32 input rays',()=>{
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);assert.deepEqual(report.errors,[]);
  assert.equal(read('probe/source.wgsl').toString(),f.source);assert.equal(read('probe/mutant.wgsl').toString(),f.mutant);
  assert.ok(read('probe/uniforms.bin').equals(f.uniforms));assert.ok(read('probe/rays.bin').equals(Buffer.from(f.input.buffer)));
  for(const n of ['actual','biased-field-control'])assert.deepEqual(json('probe/'+n+'-diagnostics.json'),[]);
});
test('raw outputs reproduce finite field/coverage gates and expose grazing depth disagreement',()=>{
  for(const name of ['actual','biased-field-control']){
    const actual=checkViewLodRays(f,read('probe/'+name+'.bin')),{worstDepthRay,...original}=actual;
    assert.deepEqual(original,report.planes[name]);assert.equal(actual.ordinaryAccepted,false);
  }
  const result=checkViewLodRays(f,read('probe/actual.bin'));
  assert.deepEqual(result,json('probe/post-run-depth-analysis.json'));
  assert.equal(result.common,130);assert.equal(result.meshMisses,57);assert.equal(result.canonicalMisses,34);
  assert.equal(result.maxDepthDifference,2.55010986328125);assert.ok(result.worstDepthRay.normalCosine<.081);
  assert.ok(result.maxRootField<=.05);assert.ok(result.maxCpuGpuFieldError<.0001);
  assert.equal(report.planes['biased-field-control'].sampledAccepted,false);
});
test('nonfinite output, tail overwrite and forged near-surface values fail replay',()=>{
  const bytes=read('probe/actual.bin'),nan=Buffer.from(bytes);nan.writeFloatLE(NaN,0);assert.throws(()=>checkViewLodRays(f,nan));
  const tail=Buffer.from(bytes);tail.writeUInt32LE(0,f.count*16);assert.throws(()=>checkViewLodRays(f,tail));
  const row=f.metadata.references.findIndex(r=>r.t>0),biased=Buffer.from(bytes);biased.writeFloatLE(10,row*16+8);
  assert.equal(checkViewLodRays(f,biased).sampledAccepted,false);
});
const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('canonical view-root and biased-control modules compile in native Naga',{skip:!existsSync(validator)},()=>{
  for(const name of ['source','mutant']){
    const result=spawnSync(validator,[],{input:read('probe/'+name+'.wgsl'),encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr||result.stdout);
  }
});
