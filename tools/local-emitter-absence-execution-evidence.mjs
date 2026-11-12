import assert from 'node:assert/strict';
import {readFile,readFileSync} from 'node:fs';
import {promisify} from 'node:util';
import {resolve} from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {buildLocalEmitterAbsenceSource,validateLocalEmitterAbsenceUniforms} from '../shaders/webgpu/local-emitter-absence-source.mjs';
import {localEmitterExecutionCases,seedLocalEmitterRecords} from './helpers/local-emitter-execution.mjs';
const readAsync=promisify(readFile),sha=b=>createHash('sha256').update(b).digest('hex');

export async function readLocalEmitterAbsenceExecution(directory,{read:port=n=>readAsync(resolve(directory,n))}={}){
  const read=n=>port('probe/'+n),json=async n=>JSON.parse(await read(n));
  const owner=JSON.parse(await port('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const report=await json('report.json'),manifest=await json('canonical-manifest.json');
  assert.equal(report.emitterAbsence,true);assert.equal(report.defaultActivated,false);assert.equal(report.passed,true);
  assert.equal(report.visibilityLoop,undefined);assert.equal(report.headlampQueryLoop,undefined);
  assert.deepEqual(report.errors,[]);assert.equal(report.records.length,2);
  assert.deepEqual(manifest,await json('candidate-manifest.json'));
  assert.equal(manifest.entryPoint,'directMain','This reader qualifies dry Direct only');
  assert.equal(manifest.primaryWater,false);
  assert.deepEqual(await json('parameters.json'),{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,
    primaryWater:false,lineLighting:true,globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,
    reliefDirectionalBounds:true,solarParentDirectionalBounds:true,reliefSourceCapability:'point-pair-v3-v4',cooperativeAtmosphere:false});
  const original=await read('canonical.wgsl'),candidate=await read('local-emitter-absence.wgsl');
  assert.equal(sha(original),'2ed0bde53b501c175a9e6f910bdec049e9ecb779b4aedae3e178a71b2a969cbd');
  const context={window:{}};
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const policy={headlamp:false,lineLights:false};
  assert.equal(candidate.toString(),buildLocalEmitterAbsenceSource(original.toString(),context.window.EngineWgslModuleSelector,
    {entryPoint:'directMain',...policy}));
  for(const [i,label]of ['canonical','local-emitter-absence'].entries()){
    const row=report.records[i],source=i?candidate:original;
    assert.equal(row.label,label);assert.equal(row.sha256,sha(source));assert.equal(row.bytes,source.length);
    assert.ok(Number.isFinite(row.moduleMs)&&row.moduleMs>=0&&Number.isFinite(row.pipelineMs)&&row.pipelineMs>0);
    assert.deepEqual(row,await json(label+'-timing.json'));
    assert.ok((await json(label+'-diagnostics.json')).every(m=>m.type!=='error'));
  }
  const execution=await json('execution-report.json');
  assert.deepEqual(execution,report.execution);assert.equal(execution.passed,true);assert.equal(execution.completed,true);
  const cases=localEmitterExecutionCases({absenceOnly:true}),recipe=seedLocalEmitterRecords(manifest);
  assert.deepEqual(execution.cases.map(c=>c.name),cases.map(c=>c[0]));
  const seed=await read('execution-seed.f32.bin');assert.ok(seed.equals(Buffer.from(recipe.data.buffer)));
  for(const [index,input]of recipe.gbuffer.entries())
    assert.ok((await read('execution-gbuffer-'+index+'.bin')).equals(Buffer.from(input.data.buffer)));
  const spheres=new Float32Array(32*16);spheres.set([0,5,0,1]);
  assert.ok((await read('execution-spheres.bin')).equals(Buffer.from(spheres.buffer)));
  assert.ok((await read('execution-lines.bin')).equals(Buffer.from(new Float32Array([-4,10,0,.15,4,10,0,3,1,.8,.6,0]).buffer)));
  for(const [index,row]of execution.cases.entries()){
    const a=await read('execution-'+row.name+'-canonical.bin'),b=await read('execution-'+row.name+'-candidate.bin');
    assert.equal(a.length,seed.length);assert.ok(a.equals(b),'Complete output '+row.name);
    assert.equal(sha(a),row.canonicalSha256);assert.equal(row.exact,true);
    const color=[0,4,8].map(o=>a.readFloatLE(recipe.colorOffset+o));assert.deepEqual(color,row.firstColor);
    assert.ok(color.some((v,i)=>v!==recipe.data[recipe.colorOffset/4+i]),'Active output witness');
    for(let o=0;o<a.length;o+=4)assert.ok(Number.isFinite(a.readFloatLE(o)));
    for(let i=0;i<64;i++)for(let o=0;o<recipe.stride;o+=4){
      if(recipe.colorOffsets.some(c=>o>=c&&o<c+12))continue;
      assert.equal(a.readUInt32LE(i*recipe.stride+o),seed.readUInt32LE(i*recipe.stride+o));
    }
    for(const i of [7,8])assert.ok(a.subarray(i*recipe.stride,(i+1)*recipe.stride).equals(seed.subarray(i*recipe.stride,(i+1)*recipe.stride)));
    const u=await read('execution-'+row.name+'-uniform.bin');assert.equal(u.length,496);
    const [,playerLightIntensity,lineLightCount,sphereCount,method,shadows]=cases[index];
    const expected=new Float32Array(124);
    expected.set([8,8,0,0]);expected.set([0,1,4,60],4);
    expected[13]=shadows;expected[14]=method;expected[18]=1;expected[20]=1;expected[24]=100;expected[27]=sphereCount;
    expected.set([0,10,0,playerLightIntensity],32);expected.set([1,.8,.6,0],36);expected.set([0,1,0,0],40);
    expected.set([0,-100,0,1],56);expected.set([0,100,lineLightCount,.15],88);expected.set([0,-1,0,.5],92);expected[96]=1;
    expected.set([0,0,-1],72);expected.set([1,0,0],76);expected.set([0,1,0],80);
    assert.ok(u.equals(Buffer.from(expected.buffer)),'Complete uploaded uniform recipe');
    assert.equal(u.readFloatLE(35*4),playerLightIntensity);assert.equal(u.readFloatLE(90*4),lineLightCount);
    assert.equal(u.readFloatLE(27*4),sphereCount);assert.equal(u.readFloatLE(14*4),method);assert.equal(u.readFloatLE(13*4),shadows);
    validateLocalEmitterAbsenceUniforms(policy,{playerLightIntensity:u.readFloatLE(35*4),lineLightCount:u.readFloatLE(90*4)});
  }
  const baseline=await json('baseline-execution-report.json');
  assert.equal(baseline.completed,true);assert.equal(baseline.baselineOnly,true);
  const energy=name=>{
    const b=baseline.cases.find(c=>c.name===name);assert.ok(b);
    const bytesPromise=read('baseline-execution-'+name+'-canonical.bin');
    return bytesPromise.then(bytes=>{assert.equal(sha(bytes),b.canonicalSha256);
      return [0,4,8].reduce((s,o)=>s+bytes.readFloatLE(recipe.colorOffset+o),0);});
  };
  for(const lamp of ['headlamp','line']){
    assert.ok(await energy(lamp+'-clear')>await energy('ambient'));
    assert.ok(await energy(lamp+'-blocked')<await energy(lamp+'-clear'));
  }
  return {kind:'direct',wet:false,cases:cases.length,exact:true,defaultActivated:false,
    canonicalPipelineMs:report.records[0].pipelineMs,candidatePipelineMs:report.records[1].pipelineMs,
    scope:'Dry Direct seeded complete output only; no full-RHI, toggles, cold-start, other transports or FPS acceptance'};
}
