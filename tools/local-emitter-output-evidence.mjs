import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {archivedLocalEmitterReference,ANALYTIC_REFERENCE_CASES} from './helpers/archived-local-emitter-reference.mjs';
import {seedLocalEmitterRecords} from './helpers/local-emitter-execution.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const names=['ambient','headlamp-clear','headlamp-blocked','line-clear','line-blocked',
  'both-clear','both-blocked','shadows-off','sampled','hard'];

export function verifyLocalEmitterOutputs({manifest,seed,report,outputs,expectedNames=names}){
  const wet=manifest.primaryWater===true,stride=wet?1024:384,capacity=wet?4:1;
  const ls=manifest.layouts,pixel=ls[wet?'SpecularContinuationPixel':'SpecularCompactPixel'];
  const at=(layout,name)=>{const m=layout.members.find(m=>m.name===name);assert.ok(m);return m.offset;};
  assert.equal(manifest.bytesPerPixel,stride);assert.equal(pixel.stride,stride);assert.equal(seed.length,64*stride);
  const parent=wet?at(pixel,'parent'):0,pl=ls.SpecularContinuationParent,leaf=ls.SpecularContinuationLeaf;
  const first=wet?parent+at(pl,'leaves'):at(pixel,'leaf'),hit=at(leaf,'hit');
  const colors=Array.from({length:capacity},(_,i)=>first+i*leaf.stride+at(leaf,'color'));
  assert.equal(report.passed,true);assert.equal(report.resourcesDestroyed,28);
  assert.ok(expectedNames.every(name=>names.includes(name)));
  assert.deepEqual(report.cases.map(c=>c.name),expectedNames);const states=[];
  const energy=c=>c.reduce((a,b)=>a+b,0);
  for(const row of report.cases){
    const a=outputs[row.name].canonical,b=outputs[row.name].candidate;
    assert.equal(a.length,seed.length);assert.ok(a.equals(b),'Complete scratch '+row.name);
    assert.equal(sha(a),row.canonicalSha256);
    for(let pos=0;pos<a.length;pos+=4)assert.ok(Number.isFinite(a.readFloatLE(pos)));
    for(let i=0;i<64;i++){
      const base=i*stride,enabled=seed.readFloatLE(base+at(pixel,'isSpecular'))>=.5
        &&seed.readFloatLE(base+at(pixel,'base')+at(ls.SpecularStageBase,'applyReflection'))>=.5;
      const waterMode=wet&&seed.readFloatLE(base+parent+at(pl,'waterMode'))>.5;
      const count=!enabled?0:waterMode?Math.trunc(seed.readFloatLE(base+parent+at(pl,'rayCount')))*2:1;
      assert.ok(count>=0&&count<=capacity);
      for(let j=0;j<stride;j++)if(!colors.some((c,index)=>index<count&&j>=c&&j<c+12))
        assert.equal(a[base+j],seed[base+j],'Unwritten byte must remain exact');
      for(let j=0;j<count;j++){
        const l=base+first+j*leaf.stride,h=l+hit;
        const color=Array.from({length:3},(_,k)=>a.readFloatLE(base+colors[j]+k*4));
        if(waterMode&&seed.readFloatLE(l+at(leaf,'status'))!==1
          ||!waterMode&&seed.readFloatLE(h+at(ls.Hit,'t'))<0)assert.deepEqual(color,[0,0,0]);
        else if(!waterMode&&!(seed.readFloatLE(l+at(leaf,'useShaded'))>.5))
          assert.deepEqual(color,Array.from({length:3},(_,k)=>seed.readFloatLE(h+at(ls.Hit,'color')+k*4)));
        else if(seed.readFloatLE(h+at(ls.Hit,'emission'))>.001){
          const emission=seed.readFloatLE(h+at(ls.Hit,'emission'));
          assert.deepEqual(color,Array.from({length:3},(_,k)=>Math.fround(seed.readFloatLE(h+at(ls.Hit,'color')+k*4)*emission)));
        }
      }
    }
    const color=Array.from({length:3},(_,k)=>a.readFloatLE(colors[0]+k*4));assert.deepEqual(color,row.firstColor);
    states.push({name:row.name,color});
  }
  const color=name=>states.find(s=>s.name===name).color;
  for(const lamp of ['headlamp','line']){
    assert.ok(energy(color(lamp+'-clear'))>energy(color('ambient')));
    assert.ok(energy(color(lamp+'-blocked'))<energy(color(lamp+'-clear')));
  }
  assert.deepEqual(color('shadows-off'),color('both-clear'));
  return {wet,stride,capacity,states,completeScratchExact:true,positiveLightAndShadow:true,
    limits:'Synthetic local-kernel scratch only, not full water optics/direct/scene/native/Metal/FPS acceptance'};
}
async function readCapture(directory,caseNames){
  const file=typeof directory==='function'?directory:name=>readFile(resolve(directory,name));
  const read=name=>file('probe/'+name),json=async name=>JSON.parse(await read(name));
  const owner=JSON.parse(await file('owner.json'));assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const report=await json('report.json');assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.enabledLimits.maxStorageBuffersPerShaderStage,8);
  const execution=await json('execution-report.json');assert.deepEqual(execution,report.execution);
  for(const record of report.records)assert.equal(sha(await read(record.label+'.wgsl')),record.sha256);
  const outputs={};for(const name of caseNames)outputs[name]=Object.fromEntries(await Promise.all(
    ['canonical','candidate'].map(async role=>[role,await read('execution-'+name+'-'+role+'.bin')])));
  return {read,json,top:report,manifest:await json('candidate-manifest.json'),seed:await read('execution-seed.f32.bin'),report:execution,outputs};
}
export async function readLocalEmitterExecution(directory){
  const capture=await readCapture(directory,names);assert.equal(capture.top.reference,undefined);
  return verifyLocalEmitterOutputs(capture);
}
export async function readLocalShadowMethodExecution(directory){
  const c=await readCapture(directory,ANALYTIC_REFERENCE_CASES),reference=archivedLocalEmitterReference();
  assert.deepEqual(c.top.reference,reference.identity);assert.deepEqual(c.report.reference,reference.identity);
  assert.equal(c.top.canonicalMs,undefined,'No newly executed canonical timing');assert.equal(c.top.records.length,1);
  reference.assertSource(await c.read('reference-original.wgsl'));reference.assertContracts(await c.json('contracts.json'));
  const array=bytes=>new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  reference.assertScene({manifest:c.manifest,seed:{data:array(c.seed)},spheres:array(await c.read('execution-spheres.bin')),
    line:array(await c.read('execution-lines.bin')),packets:{boxes:new Float32Array(24),character:new Float32Array(32),
      terrain:new Float32Array(32),water:new Float32Array(32),relief:new Float32Array(256)}});
  for(const name of ANALYTIC_REFERENCE_CASES){
    const u=array(await c.read('execution-'+name+'-uniform.bin'));
    assert.ok(reference.read(name,u).equals(c.outputs[name].canonical));
  }
  const original=(await c.read('reference-original.wgsl')).toString(),window={};
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  window.EngineShaderChunks={webgpuRay:{createRayShadowLocalWGSL:()=>original,createRayLineLightShadingWGSL:()=>original}};
  vm.runInNewContext((await c.read('local-shadow-method.js')).toString(),{window});
  assert.equal(window.EngineLocalShadowMethod.classify(3).key,'analytic/analytic');
  const record=c.top.records[0];assert.equal(record.label,'analytic-combined');
  assert.equal((await c.read(record.label+'.wgsl')).toString(),window.EngineLocalShadowMethod.specialize(original,3,'specularMain'));
  const result=verifyLocalEmitterOutputs({...c,expectedNames:ANALYTIC_REFERENCE_CASES});
  return {...result,canonicalExecution:'Archived owner16016 only; not executed now',moduleMs:record.moduleMs,pipelineMs:record.pipelineMs,
    sourceSha256:record.sha256,limits:result.limits+'; no matched compilation baseline/cold-cache/population timing proof'};
}
export async function readWetLocalShadowMethodExecution(directory){
  const c=await readCapture(directory,ANALYTIC_REFERENCE_CASES);
  assert.equal(c.manifest.primaryWater,true);assert.equal(c.top.reference,undefined);
  assert.deepEqual(c.manifest,await c.json('canonical-manifest.json'));
  assert.deepEqual(c.top.records.map(r=>r.label),['canonical','analytic-combined']);
  const spheres=new Float32Array(32*16);spheres.set([0,5,0,1]);
  assert.ok((await c.read('execution-spheres.bin')).equals(Buffer.from(spheres.buffer)));
  assert.ok((await c.read('execution-lines.bin')).equals(Buffer.from(new Float32Array([-4,10,0,.15,4,10,0,3,1,.8,.6,0]).buffer)));
  const original=await c.read('canonical.wgsl');
  assert.equal(sha(original),'93ef9d0c164349aeb540c1469d7d24631c0b4853701e8ab94b4b8db2c79844b1');
  assert.ok(original.equals(await c.read('reference-original.wgsl')));
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  window.EngineShaderChunks={webgpuRay:{createRayShadowLocalWGSL:()=>original.toString(),createRayLineLightShadingWGSL:()=>original.toString()}};
  vm.runInNewContext((await c.read('local-shadow-method.js')).toString(),{window});
  assert.equal((await c.read('analytic-combined.wgsl')).toString(),window.EngineLocalShadowMethod.specialize(original.toString(),3,'specularMain'));
  assert.ok(c.seed.equals(Buffer.from(seedLocalEmitterRecords(c.manifest).data.buffer)));
  assert.ok(c.seed.equals(await c.read('baseline-execution-seed.f32.bin')));
  const baseline=await c.json('baseline-execution-report.json');assert.equal(baseline.baselineOnly,true);
  assert.equal(baseline.completed,true);assert.equal(baseline.passed,false);assert.equal(baseline.resourcesDestroyed,28);
  for(const [n,name]of ANALYTIC_REFERENCE_CASES.entries()){
    assert.ok(c.outputs[name].canonical.equals(await c.read('baseline-execution-'+name+'-canonical.bin')));
    const u=await c.read('execution-'+name+'-uniform.bin');assert.equal(u.length,496);
    assert.ok(u.equals(await c.read('baseline-execution-'+name+'-uniform.bin')));
    const [headlamp,lineCount,sphereCount,shadows]=[
      [0,0,0,1],[2,0,0,1],[2,0,1,1],[0,1,0,1],[0,1,1,1],[2,1,0,1],[2,1,1,1],[2,1,1,0]][n];
    const expected=new Float32Array(124);expected.set([8,8,0,0]);expected.set([0,1,4,60],4);
    expected[13]=shadows;expected[14]=3;expected[18]=1;expected[20]=1;expected[24]=100;expected[27]=sphereCount;
    expected.set([0,10,0,headlamp],32);expected.set([1,.8,.6,0],36);expected.set([0,1,0,0],40);
    expected.set([0,-100,0,1],56);expected.set([0,100,lineCount,.15],88);expected.set([0,-1,0,.5],92);expected[96]=1;
    assert.ok(u.equals(Buffer.from(expected.buffer)),'Fixed wet uniform recipe '+name);
  }
  return {...verifyLocalEmitterOutputs({...c,expectedNames:ANALYTIC_REFERENCE_CASES}),records:c.top.records,
    limits:'Wet local-stage complete1024B scratch only; downstream Beer/sky/water optics/full-scene/native/FPS unqualified'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const mode=process.argv[3];assert.ok(process.argv.length===3||process.argv.length===4&&['--analytic-reference','--wet-analytic'].includes(mode));
  const verify=mode==='--wet-analytic'?readWetLocalShadowMethodExecution:mode?readLocalShadowMethodExecution:readLocalEmitterExecution;
  console.log(JSON.stringify(await verify(process.argv[2]),null,2));
}
