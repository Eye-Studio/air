import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {packSolarWitness,unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildSolarWitnessMarchTrace as build,analyzeSolarWitnessMarchTrace as analyze,
  stageSolarWitnessMarchTrace as stage,SOLAR_MARCH_LAYOUT as layout,SOLAR_MARCH_REASONS as reasons} from '../tools/solar-witness-march-trace.mjs';

test('retained actual GPU traces isolate cap exhaustion, not masking/retries/stagnation',async()=>{
  const report=async name=>JSON.parse(await readFile(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/'+name,import.meta.url),'utf8'));
  const baseline=analyze(await report('march-baseline-report.json'),{expectedBodyWord:3212836864});
  const candidate=analyze(await report('march-candidate-report.json'),{expectedBodyWord:1168333501});
  assert.equal(baseline.status,'MATCHED_TRACE');assert.equal(candidate.status,'MATCHED_TRACE');
  const b=baseline.diagnostic,c=candidate.diagnostic;
  assert.deepEqual([b.reason,b.attempts,b.retries,b.stagnations,b.masked],[9,1024,0,0,0]);
  assert.equal(b.committedT,4718.02880859375);assert.equal(b.committedF,.724700927734375);
  assert.deepEqual([c.reason,c.attempts,c.retries,c.stagnations,c.masked],[6,170,5,0,0]);
  assert.equal(c.rawRelief,5227.34228515625);
  assert.equal(c.probeF,.042877197265625);
});

const h=await loadRayTransport('specular'),file='specular-solar-lighting.wgsl',range=h.builder.functionRange;
const graph=h.manifest.buildSpecularTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,globalRelief:true,
  primaryWater:false,cloudTransport:false,lineLighting:false});
const baseline=graph.files[file],candidate=h.window.EngineReliefDirectionalBuilder.applySolarSkyBodyDirectionalGraph(graph,range).files[file];
const sha=b=>createHash('sha256').update(b).digest('hex');
const strip=text=>text.replace(/\/\* solarMarchTrace:begin \*\/[\s\S]*?\/\* solarMarchTrace:end \*\//g,'');
function capture(){
  const record=new Uint8Array(384),v=new DataView(record.buffer),uniform=new Uint8Array(496),relief=new Uint8Array(128);
  v.setFloat32(0,1,true);v.setFloat32(16,1,true);v.setFloat32(240,-1,true);v.setFloat32(232,-1,true);
  new DataView(uniform.buffer).setFloat32(46*4,1,true);new DataView(relief.buffer).setFloat32(0,3,true);
  return {metadata:{serial:232},width:788,height:559,analysis:{status:'FAIL'},witness:{x:346,y:202,
    resources:{uniform,terrain:new Uint8Array(64),relief},sources:{baseline,candidate},
    arms:Object.fromEntries(['baseline','candidate'].map(arm=>[arm,{record:record.slice(),recordStride:384,tileIndex:1,
      offset:19891968,tile:{x:256,y:0,width:256,height:256}}]))}};
}
const packet=async c=>unpackSolarWitness(await packSolarWitness(c??capture()));
function report({reason=9,attempts=1024,retries=0,stagnations=0,raw=-1,body=-1,masked=0}={}){
  const values=[raw,masked,reason,attempts?attempts-1:0,attempts,retries,stagnations,5000,.1,1.4,1000,0,.01,10000,5001,.09,1,-1,body,1234];
  const view=new DataView(new ArrayBuffer(80));values.forEach((value,i)=>view.setFloat32(i*4,value,true));
  return {status:'PASS',errors:[],completionRecords:1,words:values.map((_,i)=>view.getUint32(i*4,true))};
}

test('only selected root is instrumented; removing tags recovers exact original math/branch/order',async()=>{
  const p=await packet();
  for(const arm of ['baseline','candidate']){
    const r=await build(p,arm),root=(arm==='candidate'?'solarSkyBody_':'')+'intersectGlobalReliefDistance';
    const instrumented=range(r.code,root).text;
    assert.equal(strip(instrumented),r.originalFunction);assert.equal(r.originalFunctionSHA256,sha(r.originalFunction));
    assert.equal(r.capturedSourceSHA256,sha(r.source));assert.equal(r.stepLimit,1024);
    assert.deepEqual(r.completion,{strideWords:20,offsetWords:19,value:1150959616});assert.equal(r.outputBytes,80);
    assert.equal((r.code.match(new RegExp('\\b'+root+'\\(', 'g'))||[]).length,2,'one definition plus exactly one invocation');
    assert.doesNotMatch(r.code,/fn (?:solarSkyBody_)?intersectGravityBodyDistanceHit\(/,'no second body-helper march');
    for(const match of r.code.matchAll(/\bfn ([A-Za-z_]\w*)\(/g)){
      const name=match[1];if(name===root||name===r.entryPoint)continue;
      assert.equal(range(r.code,name).text,range(r.source,name).text,'unchanged helper '+name);
    }
    assert.match(r.scope,/INSTRUMENTED/);assert.match(r.scope,/MUST match/);
  }
});

test('every terminal return tagged; retries and stagnation counted before continue/tolerance',async()=>{
  const r=await build(await packet()),text=range(r.code,'intersectGlobalReliefDistance').text;
  assert.deepEqual(Object.values(reasons),[1,2,3,4,5,6,7,8,9]);assert.equal(layout.length,20);
  for(let i=1;i<=9;i++)assert.equal((text.match(new RegExp('solarMarchReason='+i+'u;','g'))||[]).length,1);
  assert.equal((text.match(/return (?:miss|t|tNext|tHit);/g)||[]).length,9);
  assert.ok(text.indexOf('if(tNext<=t)')<text.indexOf('let nextTrace'));
  assert.ok(text.indexOf('solarMarchRetries++')<text.indexOf('continue;'));
  assert.match(text,/trace = nextTrace;\/\* solarMarchTrace:begin \*\/solarMarchT=t;solarMarchF=f;/);
  assert.match(r.code,/if\(raw>0\.01\)\{masked=gravityBodySphereRootMasked\(ro,rd,raw\);\}/);
  assert.match(r.code,/intersectTerrainPatch\(ro,rd,terrainMin,1\.0e12\)\.x/);
  assert.match(r.code,/\(ro,rd,0\.01,1\.0e12\)/);
});

test('root/dependency/constant pins, duplicate/instrumented sources fail closed',async()=>{
  for(const mutate of [s=>s.replace('let stepLimit = select(GLOBAL_RELIEF_MAX_STEPS, 1024,','let stepLimit = select(GLOBAL_RELIEF_MAX_STEPS, 1023,'),
    s=>s.replace('const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;','const GLOBAL_RELIEF_OVERRELAX: f32 = 1.4;'),
    s=>s.replace('const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;','const GLOBAL_RELIEF_MAX_STEPS: i32 = 193;'),
    s=>s.replace('fn intersectGlobalReliefDistance(', 'fn changedRoot('),
    s=>s+'\nvar<private> solarMarchCollision:u32=0u;']){
    const c=capture();c.witness.sources.baseline=mutate(baseline);await assert.rejects(build(await packet(c)));
  }
});

test('analysis requires exact retained uninstrumented body bits before assigning terminal mechanism',()=>{
  const good=report(),baselineWord=3212836864,candidateWord=1168333501;
  assert.equal(analyze(good,{expectedBodyWord:baselineWord}).status,'MATCHED_TRACE');
  const mismatch=analyze(good,{expectedBodyWord:candidateWord});assert.equal(mismatch.status,'REJECT');assert.equal(mismatch.mechanismEligible,false);
  const view=new DataView(new ArrayBuffer(4));view.setUint32(0,candidateWord,true);const body=view.getFloat32(0,true);
  const candidateReport=report({reason:6,attempts:900,raw:body,body});
  const result=analyze(candidateReport,{expectedBodyWord:candidateWord});assert.equal(result.status,'MATCHED_TRACE');
  assert.equal(result.diagnostic.rawRelief,5227.34228515625);assert.equal(result.diagnostic.terrain,-1);
  const masked=report({reason:6,attempts:900,raw:body,body:-1,masked:1});
  assert.equal(analyze(masked,{expectedBodyWord:baselineWord}).diagnostic.masked,1);
  for(const mutate of [r=>r.status='FAIL',r=>delete r.errors,r=>r.errors.push('device'),r=>r.words.pop(),
    r=>r.words[19]=0,r=>r.completionRecords=0,r=>r.words[1]=-1,r=>r.words[8]=0x7fc00000,
    r=>r.words[2]=0,r=>r.words[4]=0]){
    const r=report();mutate(r);assert.throws(()=>analyze(r,{expectedBodyWord:baselineWord}));
  }
  assert.throws(()=>analyze(good),/Retained/);
});

test('fresh staged fixture is instrumented, hash-bound, and contains no automatic comparison/timing arm',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'air-solar-march-'));
  try{
    const input=join(directory,'capture.airsolar'),out=join(directory,'new'),bytes=await packSolarWitness(capture());await writeFile(input,bytes);
    const receipt=await stage(input,out),text=await readFile(join(out,'fixture.json')),fixture=JSON.parse(text);
    assert.equal(receipt.instrumented,true);assert.equal(receipt.captureSHA256,sha(bytes));assert.equal(receipt.fixtureSHA256,sha(text));
    assert.equal(receipt.originalFunctionSHA256,sha(await readFile(join(out,'uninstrumented-root.wgsl'))));
    assert.equal(receipt.stepLimit,1024);assert.equal(fixture.outputBytes,80);assert.equal('comparisonCode'in fixture,false);
    assert.deepEqual(fixture.groups.map(g=>g.map(b=>b.binding)),[[0,16,18],[],[],[0,1]]);
    await assert.rejects(stage(input,out),/EEXIST/);
  }finally{await rm(directory,{recursive:true,force:true});}
});

const actual=process.env.AIR_SOLAR_PIXEL_WITNESS||fileURLToPath(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz',import.meta.url));
const fallback=fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe',import.meta.url));
const validator=process.env.AIR_WGSL_VALIDATOR||(existsSync(fallback)?fallback:null);
test('retained actual SKY snapshot both instrumented closures, optional real Naga NOT GPU',{skip:!existsSync(actual)},async()=>{
  const raw=await readFile(actual),bytes=new Uint8Array(actual.endsWith('.gz')?gunzipSync(raw,{maxOutputLength:72*1024*1024}):raw);
  assert.equal(sha(bytes),'860b304c4b7cbe91f35326d9c7383e06fd42a0e094e2a9421b231f2418ca56d6');
  const p=await unpackSolarWitness(bytes);
  for(const arm of ['baseline','candidate']){
    const r=await build(p,arm);assert.equal(r.stepLimit,1024);
    assert.deepEqual(Array.from(new Uint32Array(r.directions.buffer)),[3166138560,1064000094,3200851521,0]);
    if(validator){const result=spawnSync(validator,[],{input:r.code,encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);}
  }
});
