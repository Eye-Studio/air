import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildLocalVisibilityLoopSource} from '../shaders/webgpu/local-visibility-loop-source.mjs';
import {LOCAL_VISIBILITY_BOUNDARY_METHODS,seedLocalEmitterRecords} from './helpers/local-emitter-execution.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function readLocalVisibilityLoopEvidence(directory,{read:port=n=>readFile(resolve(directory,n))}={}){
  const read=n=>port('probe/'+n),json=async n=>JSON.parse(await read(n));
  const owner=JSON.parse(await port('owner.json'));
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  const report=await json('report.json');assert.equal(report.passed,true);assert.equal(report.visibilityLoop,true);
  assert.equal(report.defaultActivated,false);assert.deepEqual(report.errors,[]);
  const params=await json('parameters.json');assert.deepEqual(params,{maxSpheres:32,worldGeometry:true,orbitalGeometry:false,
    primaryWater:false,lineLighting:true,globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,
    reliefDirectionalBounds:true,solarParentDirectionalBounds:true,reliefSourceCapability:'point-pair-v3-v4',cooperativeAtmosphere:false});
  const manifest=await json('canonical-manifest.json');assert.deepEqual(manifest,await json('candidate-manifest.json'));
  assert.ok(['directMain','specularMain'].includes(manifest.entryPoint));
  const kind=manifest.entryPoint==='directMain'?'direct':'specular';
  const original=await read('canonical.wgsl'),candidate=await read('visibility-loop.wgsl');
  assert.equal(sha(original),kind==='direct'?'2ed0bde53b501c175a9e6f910bdec049e9ecb779b4aedae3e178a71b2a969cbd'
    :'8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42');
  const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  assert.equal(candidate.toString(),buildLocalVisibilityLoopSource(original.toString(),context.window.EngineWgslModuleSelector.functionRange));
  assert.equal(report.records.length,2);
  for(const[index,label]of ['canonical','visibility-loop'].entries()){
    const record=report.records[index],source=index?candidate:original;
    assert.equal(record.label,label);assert.equal(record.sha256,sha(source));assert.equal(record.bytes,source.length);
    assert.ok(Number.isFinite(record.moduleMs)&&record.moduleMs>=0&&Number.isFinite(record.pipelineMs)&&record.pipelineMs>0);
    assert.deepEqual(await json(label+'-timing.json'),record);
    assert.ok(!(await json(label+'-diagnostics.json')).some(m=>m.type==='error'));
  }
  const execution=await json('execution-report.json');assert.equal(execution.passed,true);assert.equal(execution.completed,true);
  assert.equal(execution.baselineOnly,false);
  const contracts=await json('contracts.json');
  const textures=contracts.sceneLayout.filter(e=>e.texture).length
    +contracts.layouts[contracts.passLayouts[kind]].length;
  // Eight scene buffers (including the line-light buffer), tile, scratch and readback.
  assert.equal(execution.resourcesDestroyed,11+textures,'Recorded cleanup must cover the entire owned fixture recipe');
  const names=['ambient','headlamp-clear','headlamp-blocked','line-clear','line-blocked','both-clear','both-blocked','shadows-off','sampled','hard',
    ...LOCAL_VISIBILITY_BOUNDARY_METHODS.map(m=>'line-method-'+m)];
  assert.deepEqual(execution.cases.map(c=>c.name),names);
  const caseInputs=[[0,0,0,3,1],[2,0,0,3,1],[2,0,1,3,1],[0,1,0,3,1],[0,1,1,3,1],
    [2,1,0,3,1],[2,1,1,3,1],[2,1,1,3,0],[2,1,1,1,1],[2,1,1,0,1],
    ...LOCAL_VISIBILITY_BOUNDARY_METHODS.map(m=>[0,1,1,m,1])];
  const recipe=seedLocalEmitterRecords(manifest),seed=await read('execution-seed.f32.bin');
  assert.ok(seed.equals(Buffer.from(recipe.data.buffer)));assert.equal(seed.length,64*recipe.stride);
  const spheres=new Float32Array(32*16);spheres.set([0,5,0,1]);
  assert.ok((await read('execution-spheres.bin')).equals(Buffer.from(spheres.buffer)));
  assert.ok((await read('execution-lines.bin')).equals(Buffer.from(new Float32Array([-4,10,0,.15,4,10,0,3,1,.8,.6,0]).buffer)));
  if(kind==='direct')for(const [index,input]of recipe.gbuffer.entries())
    assert.ok((await read('execution-gbuffer-'+index+'.bin')).equals(Buffer.from(input.data.buffer)));
  const energy={};
  for(const[index,c]of execution.cases.entries()){
    assert.equal(c.exact,true);
    const a=await read('execution-'+c.name+'-canonical.bin'),b=await read('execution-'+c.name+'-candidate.bin');
    assert.equal(a.length,seed.length);assert.ok(a.equals(b));assert.equal(c.canonicalSha256,sha(a));
    assert.deepEqual(c.firstColor,[0,4,8].map(o=>a.readFloatLE(recipe.colorOffset+o)));
    energy[c.name]=c.firstColor.reduce((sum,v)=>sum+v,0);
    for(let offset=0;offset<a.length;offset+=4)assert.ok(Number.isFinite(a.readFloatLE(offset)));
    for(let i=0;i<64;i++)for(let offset=0;offset<recipe.stride;offset+=4){
      if(recipe.colorOffsets.some(c=>offset>=c&&offset<c+12))continue;
      assert.equal(a.readUInt32LE(i*recipe.stride+offset),seed.readUInt32LE(i*recipe.stride+offset),'Noncolor record word must remain untouched');
    }
    for(const i of [7,8])assert.ok(a.subarray(i*recipe.stride,(i+1)*recipe.stride).equals(seed.subarray(i*recipe.stride,(i+1)*recipe.stride)));
    const u=await read('execution-'+c.name+'-uniform.bin');assert.equal(u.length,496);
    const[headlamp,lineCount,sphereCount,method,shadows]=caseInputs[index],expected=new Float32Array(124);
    expected.set([8,8,0,0]);expected.set([0,1,4,60],4);
    expected[13]=shadows;expected[14]=method;expected[18]=1;expected[20]=1;expected[24]=100;expected[27]=sphereCount;
    expected.set([0,10,0,headlamp],32);expected.set([1,.8,.6,0],36);expected.set([0,1,0,0],40);
    expected.set([0,-100,0,1],56);expected.set([0,100,lineCount,.15],88);expected.set([0,-1,0,.5],92);expected[96]=1;
    if(kind==='direct'){expected.set([0,0,-1],72);expected.set([1,0,0],76);expected.set([0,1,0],80);}
    assert.ok(u.equals(Buffer.from(expected.buffer)),'Complete uploaded uniform recipe must match');
  }
  for(const lamp of ['headlamp','line']){
    assert.ok(energy[lamp+'-clear']>energy.ambient,'Positive light witness');
    assert.ok(energy[lamp+'-blocked']<energy[lamp+'-clear'],'Discriminating shadow witness');
  }
  assert.deepEqual(report.execution,execution);
  const a=report.records[0],b=report.records[1];
  assert.equal(report.canonicalMs,a.moduleMs+a.pipelineMs);assert.equal(report.candidateTotalMs,b.moduleMs+b.pipelineMs);
  return {kind,cases:names.length,exact:true,canonicalPipelineMs:a.pipelineMs,candidatePipelineMs:b.pipelineMs,
    pipelineRatio:b.pipelineMs/a.pipelineMs,materialCompileGain:b.pipelineMs<=a.pipelineMs*.9,
    defaultActivated:false,scope:'One serial explicit-layout pipeline pair and seeded local-light execution; not cold startup, real character/terrain traversal, full RHI or FPS acceptance'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,3);console.log(JSON.stringify(await readLocalVisibilityLoopEvidence(process.argv[2]),null,2));
}
