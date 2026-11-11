import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {composedReliefShader} from './composed-relief-probe.mjs';
import {elideOpaquePairParent} from '../shaders/webgpu/point-pair-parent-elision.mjs';

function timing(read,report){
  const raw=read('probe/timestamps.bin'),rows=JSON.parse(read('probe/timing-rows.json'));
  assert.equal(raw.length,768);assert.equal(rows.length,48);const order=['baseline','candidate','candidate','baseline','baseline','candidate'];
  rows.forEach((v,i)=>assert.deepEqual(v,{cohort:Math.floor(i/8),role:order[Math.floor(i/8)],sample:i%8,begin:i*2,end:i*2+1}));
  const stats={};for(const role of ['baseline','candidate']){
    const values=rows.filter(v=>v.role===role).map(v=>{const a=raw.readBigUInt64LE(v.begin*8),b=raw.readBigUInt64LE(v.end*8);assert.ok(b>a&&a!==0xffffffffffffffffn);return Number(b-a)/1e6/16;}).sort((a,b)=>a-b);
    const r={medianMs:(values[11]+values[12])/2,p95Ms:values[22],values};stats[role]=r;
    for(const k of Object.keys(r))assert.deepEqual(report.timing.stats[role][k],r[k]);
  }
  const pass=stats.candidate.medianMs<=stats.baseline.medianMs*.9&&stats.candidate.p95Ms<=stats.baseline.p95Ms*1.05;assert.equal(report.costPass,pass);
  return {baselineMedianMs:stats.baseline.medianMs,candidateMedianMs:stats.candidate.medianMs,baselineP95Ms:stats.baseline.p95Ms,candidateP95Ms:stats.candidate.p95Ms,costPass:pass};
}

export function verifyPointPairElision(read,{plain,instrumented,selectorSource,uniforms,field,records,referenceInput,referenceActual}){
  const s=n=>read('scalar/'+n),q=n=>read('query/'+n),json=(read,n)=>JSON.parse(read(n));
  const sr=json(s,'probe/report.json'),qr=json(q,'probe/report.json');
  for(const[r,code,count]of [[s,1,10],[q,0,11]]){
    const owner=json(r,'owner.json'),report=json(r,'probe/report.json');assert.equal(owner.code,code);assert.equal(owner.deadlineExpired,false);
    assert.equal(owner.passed,code===0);assert.equal(report.passed,code===0);assert.equal(report.resourcesDestroyed,count);assert.equal(report.adapter.vendor,'nvidia');assert.deepEqual(report.errors,[]);
    for(const role of ['baseline','candidate'])assert.ok(!json(r,'probe/'+role+'-diagnostics.json').some(v=>v.type==='error'));
  }
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sr.uniformsSha256,sha(uniforms));assert.equal(sr.fieldSha256,sha(field));assert.equal(sr.recordsSha256,sha(records));
  assert.ok(s('probe/input.bin').equals(referenceInput));assert.ok(s('probe/expected.bin').equals(referenceActual));assert.ok(s('probe/uniforms.bin').equals(uniforms));
  for(const role of ['baseline','candidate'])assert.ok(s('probe/'+role+'-actual.bin').equals(referenceActual));
  assert.deepEqual(sr.exact,{baseline:true,candidate:true,pair:true});
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const optimized=elideOpaquePairParent(plain,selector.functionRange);
  const scalarEntry=`
@compute @workgroup_size(64) fn qaFieldMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=12305u){return;}let c=qaCases[gid.x];
  qaOutput[gid.x].fieldParentAltitudeMask.x=globalReliefField(c.ro.xyz+c.rd.xyz*c.sampleTime.x);
}`;
  for(const[role,source]of Object.entries({baseline:plain,candidate:optimized}))
    assert.equal(s('probe/'+role+'.wgsl').toString(),composedReliefShader(source,selectorSource,12305)+scalarEntry);
  const old=selector.functionRange(instrumented,'globalReliefField'),counter='\n  qaAtmosphereQueryCounters[8u] += 1u;';
  assert.equal(old.text.replace(counter,''),selector.functionRange(plain,'globalReliefField').text);
  const modified=selector.functionRange(optimized,'globalReliefField').text.replace('{','{'+counter);
  const candidate=instrumented.slice(0,old.start)+modified+instrumented.slice(old.end);
  const valid=[];for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)valid.push(records.subarray(i,i+128));assert.equal(valid.length,273);
  const input=Buffer.concat(valid.map(v=>Buffer.concat([v.subarray(0,32),v.subarray(112,128)]))),expected=Buffer.alloc(273*4);valid.forEach((v,i)=>expected.writeUInt32LE(v.readUInt32LE(56),i*4));
  assert.ok(q('probe/input.bin').equals(input));assert.ok(q('probe/uniforms.bin').equals(uniforms));assert.ok(q('probe/expected.bin').equals(expected));assert.ok(q('probe/expected-records.bin').equals(records));
  const queryEntry=`
struct QaReplayRay { ro:vec4f,rd:vec4f,sampleInfo:vec4u, }
@group(3) @binding(0) var<storage,read> qaReplayRays:array<QaReplayRay>;
@group(3) @binding(1) var<storage,read_write> qaReplayOutputs:array<f32>;
@compute @workgroup_size(64) fn qaReplayMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=273u){return;}let ray=qaReplayRays[gid.x];
  qaAtmosphereSamplePixel=ray.sampleInfo.xy;qaAtmosphereSampleEnabled=true;qaAtmosphereSampleNext=ray.sampleInfo.z;
  qaReplayOutputs[gid.x]=intersectGlobalReliefDistance(ray.ro.xyz,ray.rd.xyz,ray.ro.w,ray.rd.w);
}`;
  for(const[role,source]of Object.entries({baseline:instrumented,candidate})){
    assert.equal(q('probe/'+role+'.wgsl').toString(),selector.selectStageModuleSource(source+queryEntry,'qaReplayMain'));
    assert.ok(q('probe/'+role+'-actual.bin').equals(expected));assert.ok(q('probe/'+role+'-records.bin').equals(records));
  }
  assert.deepEqual(qr.exact,{baseline:{result:true,records:true},candidate:{result:true,records:true}});assert.equal(qr.timing.resourcesDestroyed,3);assert.equal(qr.timing.dispatches,16);assert.equal(qr.timing.warm,16);
  const scalar=timing(s,sr),query=timing(q,qr);assert.equal(scalar.costPass,false);assert.equal(query.costPass,true);
  return {scalar,query,records:273,fieldRecords:12305,scope:'Exact scalar/query component evidence only; all captured queries capped, no full RHI/FPS/production acceptance'};
}
