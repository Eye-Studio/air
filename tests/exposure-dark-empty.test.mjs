import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createExposureMeterWGSL,decodeExposureMeter} from '../shaders/webgpu/exposure-meter.mjs';

// Scalar model of the unchanged 16x16 sample grid, four 8x8 workgroups and
// pairwise F32 reduction. Source assertions/Naga accompany, not replace, GPU QA.
function reduce(luminance,{rejectBlackTail=true,classifyDarkEmpty=true}={}) {
  assert.equal(luminance.length,256);
  const result=new Float32Array(8);
  for(let gy=0;gy<2;gy++)for(let gx=0;gx<2;gx++) {
    const samples=Array.from({length:64},(_,i)=>luminance[(gy*8+Math.floor(i/8))*16+gx*8+i%8]);
    const valid=samples.map(v=>Number.isFinite(v)&&v>=0&&v<=1e20);
    const peak=Math.max(...samples.map((v,i)=>valid[i]?v:0));
    const blackLevel=Math.max(1e-8,peak*.01);
    const partial=samples.map((v,i)=>{
      if(valid[i]&&(!rejectBlackTail||v>=blackLevel))return [Math.fround(Math.log(Math.min(64,Math.max(v,1e-4)))),1];
      if(classifyDarkEmpty&&rejectBlackTail&&valid[i]&&peak<1e-8)return [-1,0];
      return [0,0];
    });
    for(let stride=32;stride;stride>>=1)for(let i=0;i<stride;i++)for(let c=0;c<2;c++)partial[i][c]=Math.fround(partial[i][c]+partial[i+stride][c]);
    result.set(partial[0],(gy*2+gx)*2);
  }
  return result;
}
const decode=values=>decodeExposureMeter(values,{classifyDarkEmpty:true});
test('valid all-dark is a bounded explicit reading; all-invalid remains absent',()=>{
  for(const value of [0,1e-12,Math.fround(1e-9)]) {
    const bytes=reduce(Array(256).fill(value));
    assert.equal(bytes.byteLength,32);assert.deepEqual(Array.from(bytes),[-64,0,-64,0,-64,0,-64,0]);
    const reading=decode(bytes);assert.deepEqual(reading,{luminance:1e-4,samples:0,darkSamples:256,darkEmpty:true});
    assert.ok(Object.isFrozen(reading));assert.equal(Math.min(160,.24/reading.luminance),160);
  }
  for(const value of [NaN,Infinity,-Infinity,-1,1e21])assert.equal(decode(reduce(Array(256).fill(value))),null);
  assert.equal(decode(new Float32Array(8)),null,'Unmarked zero-count readback is not authenticated dark');
  const sparse=Array(256).fill(NaN);sparse[0]=0;
  assert.equal(decode(reduce(sparse)),null,'Partial-invalid frames cannot establish valid all-dark sky');
  const almostValid=Array(256).fill(0);almostValid[255]=NaN;
  assert.equal(decode(reduce(almostValid)),null);
  const mixedInvalid=Array.from({length:256},(_,i)=>i%16<8?0:NaN);
  assert.equal(decode(reduce(mixedInvalid)),null);
});
test('whole black quarters never pull a real lit group toward overexposure',()=>{
  for(const litQuarter of [0,1,2,3]) {
    const pixels=Array.from({length:256},(_,i)=>(Math.floor(i/128)*2+Math.floor(i%16/8))===litQuarter?.3:0);
    const value=decode(reduce(pixels));
    assert.equal(value.samples,64);assert.equal(value.darkSamples,192);assert.equal(value.darkEmpty,false);
    assert.ok(Math.abs(value.luminance-.3)<1e-7);assert.ok(Math.abs(.24/value.luminance-.8)<1e-6);
  }
});
test('mixed groups keep black-tail rejection, dim scenes and threshold semantics',()=>{
  for(const litCount of [1,8]) {
    const pixels=Array.from({length:256},(_,i)=>i%16<litCount?.3:0),value=decode(reduce(pixels));
    assert.ok(Math.abs(value.luminance-.3)<1e-7);assert.equal(value.darkEmpty,false);
  }
  const night=decode(reduce(Array(256).fill(.0005)));
  assert.ok(Math.abs(night.luminance-.0005)<1e-9);assert.equal(night.samples,256);assert.equal(night.darkSamples,0);
  assert.equal(decode(reduce(Array(256).fill(1e-8))).samples,256,'Threshold equality is accepted, not marked');
});
test('markers are strict and cannot masquerade as ordinary zero-count sums',()=>{
  for(const marker of [-.5,-64.5,-65,-589,1,64,NaN,Infinity]) {
    const bytes=new Float32Array([marker,0,0,0,0,0,0,0]);assert.throws(()=>decode(bytes));
  }
  for(const marker of [-1,-64])assert.equal(decode(new Float32Array([marker,0,0,0,0,0,0,0])),null);
  const positive=new Float32Array([64*Math.log(.3),64,-64,0,-32,0,0,0]);
  assert.ok(Math.abs(decode(positive).luminance-.3)<1e-7);
  assert.equal(decode(positive).darkSamples,96);
});
test('opt-in policies are explicit and historical shader/decoder outputs stay unchanged',()=>{
  const legacy=createExposureMeterWGSL(),protectedSource=createExposureMeterWGSL({rejectBlackTail:true});
  assert.equal(createExposureMeterWGSL({classifyDarkEmpty:false}),legacy);
  assert.equal(createExposureMeterWGSL({rejectBlackTail:true,classifyDarkEmpty:false}),protectedSource);
  assert.doesNotMatch(legacy,/peaks|else if \(valid/);assert.doesNotMatch(protectedSource,/value = vec2f\(-1.0/);
  const current=createExposureMeterWGSL({rejectBlackTail:true,classifyDarkEmpty:true});
  assert.equal(current.replace(` else if (valid && peaks[0] < 1.0e-8) {
    // Only wholly dark groups emit markers; mixed groups retain black rejection.
    value = vec2f(-1.0, 0.0);
  }`,''),protectedSource);
  assert.equal((current.match(/textureLoad\(/g)??[]).length,1);
  assert.match(current,/result: array<vec2f>/);assert.match(current,/result\[group.y \* 2u \+ group.x\]/);
  assert.equal(decodeExposureMeter(reduce(Array(256).fill(0),{classifyDarkEmpty:false})),null);
  assert.equal(decodeExposureMeter(new Float32Array([-1,0,0,0,0,0,0,0])),null);
  for(const invalid of [null,0,1,'true']) {
    assert.throws(()=>createExposureMeterWGSL({rejectBlackTail:true,classifyDarkEmpty:invalid}));
    assert.throws(()=>decodeExposureMeter(new Float32Array(8),{classifyDarkEmpty:invalid}));
  }
  assert.throws(()=>createExposureMeterWGSL({classifyDarkEmpty:true}),/requires black-tail/);
});
test('all meter policy modules pass optional Naga validation',{skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
  for(const options of [{},{rejectBlackTail:true},{rejectBlackTail:true,classifyDarkEmpty:true}]) {
    const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:createExposureMeterWGSL(options),encoding:'utf8',timeout:10000});
    assert.equal(result.status,0,result.stderr||result.stdout||String(result.error));
  }
});
