import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildHeadlampQueryLoopSource} from '../shaders/webgpu/headlamp-query-loop-source.mjs';
import {LOCAL_VISIBILITY_BOUNDARY_METHODS,HEADLAMP_QUERY_BOUNDARY_METHODS,localEmitterExecutionCases,seedLocalEmitterRecords} from './helpers/local-emitter-execution.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

/** Read-only qualification of a seeded kernel observation, never activation. */
export async function readHeadlampQueryLoopEvidence(directory,{read:port=n=>readFile(resolve(directory,n))}={}){
  const read=n=>port('probe/'+n),json=async n=>JSON.parse(await read(n));
  const owner=JSON.parse(await port('owner.json'));
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  const report=await json('report.json'),execution=await json('execution-report.json');
  assert.equal(report.passed,true);assert.equal(report.headlampQueryLoop,true);assert.equal(report.defaultActivated,false);
  assert.equal(report.visibilityLoop,undefined);assert.deepEqual(report.errors,[]);
  assert.equal(execution.passed,true);assert.equal(execution.completed,true);assert.equal(execution.baselineOnly,false);
  assert.deepEqual(report.execution,execution);
  const manifest=await json('canonical-manifest.json');assert.deepEqual(manifest,await json('candidate-manifest.json'));
  assert.ok(['directMain','specularMain'].includes(manifest.entryPoint));
  const kind=manifest.entryPoint==='directMain'?'direct':'specular',wet=manifest.primaryWater===true;
  assert.ok(!wet||kind==='specular');
  const params=await json('parameters.json');
  assert.deepEqual(params,{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:wet,lineLighting:true,
    globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,reliefDirectionalBounds:!wet,
    solarParentDirectionalBounds:!wet,reliefSourceCapability:wet?'full':'point-pair-v3-v4',cooperativeAtmosphere:false});
  const original=await read('canonical.wgsl'),candidate=await read('headlamp-query-loop.wgsl');
  assert.equal(sha(original),kind==='direct'?'2ed0bde53b501c175a9e6f910bdec049e9ecb779b4aedae3e178a71b2a969cbd'
    :wet?'93ef9d0c164349aeb540c1469d7d24631c0b4853701e8ab94b4b8db2c79844b1'
    :'8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42');
  const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector;
  assert.equal(candidate.toString(),selector.selectStageModuleSource(buildHeadlampQueryLoopSource(original.toString(),selector.functionRange),manifest.entryPoint));
  assert.equal(report.records.length,2);
  for(const[index,label]of ['canonical','headlamp-query-loop'].entries()){
    const row=report.records[index],source=index?candidate:original;
    assert.equal(row.label,label);assert.equal(row.sha256,sha(source));assert.equal(row.bytes,source.length);
    assert.ok(Number.isFinite(row.moduleMs)&&row.moduleMs>=0&&Number.isFinite(row.pipelineMs)&&row.pipelineMs>0);
    assert.deepEqual(await json(label+'-timing.json'),row);
    assert.ok(!(await json(label+'-diagnostics.json')).some(m=>m.type==='error'));
  }
  const contracts=await json('contracts.json');
  assert.equal(execution.resourcesDestroyed,11+contracts.sceneLayout.filter(e=>e.texture).length+contracts.layouts[contracts.passLayouts[kind]].length);
  const coverageComplete=execution.cases.length===28;
  assert.ok(coverageComplete||execution.cases.length===26,'Only complete or retained legacy boundary matrices admitted');
  const methods=coverageComplete?HEADLAMP_QUERY_BOUNDARY_METHODS:LOCAL_VISIBILITY_BOUNDARY_METHODS;
  const cases=localEmitterExecutionCases().concat(methods.flatMap(m=>[0,1].map(b=>['headlamp-method-'+m+'-'+b,2,0,b,m,1])));
  assert.deepEqual(execution.cases.map(c=>c.name),cases.map(c=>c[0]));
  const recipe=seedLocalEmitterRecords(manifest),seed=await read('execution-seed.f32.bin');
  assert.ok(seed.equals(Buffer.from(recipe.data.buffer)));assert.equal(seed.length,64*recipe.stride);
  const spheres=new Float32Array(32*16);spheres.set([0,5,0,1]);
  assert.ok((await read('execution-spheres.bin')).equals(Buffer.from(spheres.buffer)));
  assert.ok((await read('execution-lines.bin')).equals(Buffer.from(new Float32Array([-4,10,0,.15,4,10,0,3,1,.8,.6,0]).buffer)));
  if(kind==='direct')for(const[index,input]of recipe.gbuffer.entries())
    assert.ok((await read('execution-gbuffer-'+index+'.bin')).equals(Buffer.from(input.data.buffer)));
  if(wet||kind==='direct')assert.deepEqual(await json('execution-layout.json'),{stride:recipe.stride,colorOffsets:recipe.colorOffsets,activeLeaves:recipe.activeLeaves,leafCapacity:recipe.leafCapacity});
  const energy={};
  for(const[index,c]of execution.cases.entries()){
    assert.equal(c.exact,true);
    const a=await read('execution-'+c.name+'-canonical.bin'),b=await read('execution-'+c.name+'-candidate.bin');
    assert.equal(a.length,seed.length);assert.ok(a.equals(b),'Complete scratch equality: '+c.name);assert.equal(c.canonicalSha256,sha(a));
    const color=[0,4,8].map(o=>a.readFloatLE(recipe.colorOffset+o));assert.deepEqual(c.firstColor,color);
    energy[c.name]=color.reduce((s,v)=>s+v,0);
    for(let o=0;o<a.length;o+=4)assert.ok(Number.isFinite(a.readFloatLE(o)));
    for(let i=0;i<64;i++)for(let o=0;o<recipe.stride;o+=4){
      if(recipe.colorOffsets.some(c=>o>=c&&o<c+12))continue;
      assert.equal(a.readUInt32LE(i*recipe.stride+o),seed.readUInt32LE(i*recipe.stride+o),'Noncolor word changed');
    }
    for(const i of [7,8])assert.ok(a.subarray(i*recipe.stride,(i+1)*recipe.stride).equals(seed.subarray(i*recipe.stride,(i+1)*recipe.stride)));
    const[,headlamp,lineCount,sphereCount,method,shadows]=cases[index],u=new Float32Array(124);
    u.set([8,8,0,0]);u.set([0,1,4,60],4);u[13]=shadows;u[14]=method;u[18]=1;u[20]=1;u[24]=100;u[27]=sphereCount;
    u.set([0,10,0,headlamp],32);u.set([1,.8,.6,0],36);u.set([0,1,0,0],40);u.set([0,-100,0,1],56);
    u.set([0,100,lineCount,.15],88);u.set([0,-1,0,.5],92);u[96]=1;
    if(kind==='direct'){u.set([0,0,-1],72);u.set([1,0,0],76);u.set([0,1,0],80);}
    assert.ok((await read('execution-'+c.name+'-uniform.bin')).equals(Buffer.from(u.buffer)),'Complete uniform recipe');
  }
  for(const lamp of ['headlamp','line']){
    assert.ok(energy[lamp+'-clear']>energy.ambient,'Positive light witness');
    assert.ok(energy[lamp+'-blocked']<energy[lamp+'-clear'],'Shadow witness');
  }
  for(const method of methods){
    const name='headlamp-method-'+method;
    assert.ok(energy[name+'-0']>energy.ambient,'Boundary positive witness: '+method);
    assert.ok(energy[name+'-1']<energy[name+'-0'],'Boundary shadow witness: '+method);
  }
  const[a,b]=report.records;
  assert.equal(report.canonicalMs,a.moduleMs+a.pipelineMs);assert.equal(report.candidateTotalMs,b.moduleMs+b.pipelineMs);
  return {kind,wet,cases:cases.length,coverageComplete,observationOnly:true,exact:true,
    canonicalPipelineMs:a.pipelineMs,candidatePipelineMs:b.pipelineMs,pipelineRatio:b.pipelineMs/a.pipelineMs,
    canonicalApiMs:report.canonicalMs,candidateApiMs:report.candidateTotalMs,apiRatio:report.candidateTotalMs/report.canonicalMs,
    speedup:b.pipelineMs<a.pipelineMs,materialCompileGain:b.pipelineMs<=a.pipelineMs*.9,defaultActivated:false,
    scope:'Serial API-wall and seeded full-scratch observation only; incomplete legacy coverage is not qualification. No cold-cache, full-RHI, real mesh/terrain traversal or FPS acceptance'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,3);console.log(JSON.stringify(await readHeadlampQueryLoopEvidence(process.argv[2]),null,2));
}
