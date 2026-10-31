import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {packSolarWitness,unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildSolarWitnessRootBracket as build,analyzeSolarWitnessRootBracket as analyze,
  stageSolarWitnessRootBracket as stage} from '../tools/solar-witness-root-bracket.mjs';

const h=await loadRayTransport('specular'),file='specular-solar-lighting.wgsl';
const graph=h.manifest.buildSpecularTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,
  cloudTransport:false,lineLighting:false});
const baseline=graph.files[file],candidate=h.window.EngineReliefDirectionalBuilder.applySolarSkyBodyDirectionalGraph(graph,h.builder.functionRange).files[file];
const lo=5225,hi=5230,sha=b=>createHash('sha256').update(b).digest('hex');
function capture(){
  const record=new Uint8Array(384),v=new DataView(record.buffer),uniform=new Uint8Array(496);
  v.setFloat32(0,1,true);v.setFloat32(16,1,true);v.setFloat32(240,-1,true);
  v.setUint32(224,0x80000000,true);v.setUint32(228,1,true);v.setFloat32(232,-1,true);
  new DataView(uniform.buffer).setFloat32(46*4,1,true);
  return {metadata:{serial:232},width:788,height:559,analysis:{status:'FAIL'},witness:{x:346,y:202,
    resources:{uniform,terrain:new Uint8Array(64),relief:new Uint8Array(128)},sources:{baseline,candidate},
    arms:Object.fromEntries(['baseline','candidate'].map(arm=>[arm,{record:record.slice(),recordStride:384,tileIndex:1,
      offset:19891968,tile:{x:256,y:0,width:256,height:256}}]))}};
}
const packet=async()=>unpackSolarWitness(await packSolarWitness(capture()));
function report(values=[1,-1,5227.3,.0001,-1,-1,1,1,lo,hi,0,1234]){
  const buffer=new ArrayBuffer(48),v=new DataView(buffer);values.forEach((x,i)=>v.setFloat32(i*4,x,true));
  return {status:'PASS',errors:[],completionRecords:1,words:Array.from({length:12},(_,i)=>v.getUint32(i*4,true))};
}

test('captured source preserved, positive/negative guard encloses exactly 24 refinement steps and output ABI',async()=>{
  const p=await packet();
  for(const arm of ['baseline','candidate']){
    const r=await build(p,{arm,lo,hi});assert.equal(r.source,arm==='baseline'?baseline:candidate);
    assert.deepEqual(r.bracket,{requested:[lo,hi],encoded:[lo,hi]});assert.equal(r.outputBytes,48);
    assert.deepEqual(r.completion,{strideWords:12,offsetWords:11,value:1150959616});
    assert.deepEqual(r.directions.subarray(0,12),p.sections[arm+'-record'].subarray(224,236));
    assert.match(r.code,/let valid=flo>0\.0 && fhi<0\.0;/);
    assert.match(r.code,/if\(valid\)\{\s*var a=lo;var b=hi;\s*for\(var i=0;i<24;i\+\+\)/);
    assert.match(r.code,/var refined=bitcast<f32>\(0x7fc00000u\);/);
    assert.match(r.code,/intersectTerrainPatch\(ro,rd,terrainExplicitRayMinT\(ro\),1e12\)\.x/);
    assert.match(r.code,new RegExp('let bodyHit='+(arm==='candidate'?'solarSkyBody_':'')+'intersectGravityBody\\(ro,rd\\)'));
    assert.doesNotMatch(r.code,/fn integrateAtmosphereSegment|fn getSkyColor/);
    for(const name of ['globalReliefField','intersectTerrainPatch','terrainExplicitRayMinT','intersectGlobalReliefDistance']){
      if(r.code.includes('fn '+name+'('))assert.equal(h.builder.functionRange(r.code,name).text,h.builder.functionRange(r.source,name).text);
    }
    const bindings=[...r.code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m=>m[1]+':'+m[2]).sort();
    assert.deepEqual(bindings,['0:0','0:16','0:18','3:0','3:1']);
  }
});

test('invalid/collapsed ranges and invalid SKY inputs rejected',async()=>{
  const p=await packet();
  for(const [a,b] of [[-1,2],[1,1],[3,2],[NaN,2],[0,Infinity],[0,1e13],[1,1+1e-10],['1',2]]){
    await assert.rejects(build(p,{lo:a,hi:b}),/Bracket/);
  }
  await assert.rejects(build(p,{lo,hi,arm:'unknown'}),/arm/);
  const bad=capture();new DataView(bad.witness.arms.baseline.record.buffer).setFloat32(240,1,true);
  await assert.rejects(build(await unpackSolarWitness(await packSolarWitness(bad)),{lo,hi}),/surface/);
});

test('analysis rejects false brackets/NaNs and does not declare either body root correct',()=>{
  const result=analyze(report(),{lo,hi});assert.equal(result.status,'BRACKET');assert.equal(result.bodyDistance,-1);
  assert.match(result.scope,/not nearest-root/);
  const other=report([1,-1,5227.3,.0001,5227.342,-1,1,1,lo,hi,0,1234]);
  assert.equal(analyze(other,{lo,hi}).status,'BRACKET');
  for(const values of [[1,2,NaN,NaN,-1,-1,1,0,lo,hi,0,1234],
    [1,-1,NaN,0,-1,-1,1,1,lo,hi,0,1234],[1,-1,5227,0,-1,-1,0,1,lo,hi,0,1234],
    [-1,1,5227,0,-1,-1,1,1,lo,hi,0,1234],[1,-1,hi+1,0,-1,-1,1,1,lo,hi,0,1234]]){
    assert.equal(analyze(report(values),{lo,hi}).status,'REJECT');
  }
  for(const mutate of [r=>delete r.errors,r=>r.errors.push('validation'),r=>r.status='FAIL',r=>r.completionRecords=0,
    r=>r.words.pop(),r=>r.words[11]=0,r=>r.words[0]=-1,r=>r.words[8]=0,r=>r.words[10]=1]){
    const r=report();mutate(r);assert.throws(()=>analyze(r,{lo,hi}));
  }
});

test('fresh staging copies all source bytes and binds range/resource/fixture hashes',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'air-solar-bracket-'));
  try{
    const input=join(dir,'capture.airsolar'),out=join(dir,'new'),bytes=await packSolarWitness(capture());await writeFile(input,bytes);
    const receipt=await stage(input,out,{arm:'candidate',lo,hi}),text=await readFile(join(out,'fixture.json')),
      fixture=JSON.parse(text);
    assert.equal(receipt.captureSHA256,sha(bytes));assert.equal(receipt.fixtureSHA256,sha(text));assert.deepEqual(receipt.bracket.encoded,[lo,hi]);
    assert.equal(fixture.outputBytes,48);assert.equal(fixture.completion.offsetWords,11);assert.equal('comparisonCode'in fixture,false);
    assert.deepEqual(fixture.groups.map(g=>g.map(b=>b.binding)),[[0,16,18],[],[],[0,1]]);
    for(const name of ['uniform','terrain','relief','directions'])assert.equal(receipt.inputSHA256[name],sha(await readFile(join(out,name+'.bin'))));
    await assert.rejects(stage(input,out,{arm:'candidate',lo,hi}),/EEXIST/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

const actual=process.env.AIR_SOLAR_PIXEL_WITNESS||fileURLToPath(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz',import.meta.url));
const fallback=fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe',import.meta.url));
const validator=process.env.AIR_WGSL_VALIDATOR||(existsSync(fallback)?fallback:null);
test('real serial232 artifact both source closures; optional actual Naga only, never GPU',{skip:!existsSync(actual)},async()=>{
  const raw=await readFile(actual),bytes=new Uint8Array(actual.endsWith('.gz')?gunzipSync(raw,{maxOutputLength:72*1024*1024}):raw);
  assert.equal(sha(bytes),'860b304c4b7cbe91f35326d9c7383e06fd42a0e094e2a9421b231f2418ca56d6');
  const p=await unpackSolarWitness(bytes);
  for(const arm of ['baseline','candidate']){
    const r=await build(p,{arm,lo,hi});
    assert.equal(sha(r.uniforms),'c60540e324afd1fcdfe0c65856afd55a87d429133b425947f65995a1503cb2c2');
    assert.deepEqual(Array.from(new Uint32Array(r.directions.buffer)),[3166138560,1064000094,3200851521,0]);
    if(validator){const result=spawnSync(validator,[],{input:r.code,encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);}
  }
});
