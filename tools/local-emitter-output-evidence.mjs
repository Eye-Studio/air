import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const names=['ambient','headlamp-clear','headlamp-blocked','line-clear','line-blocked',
  'both-clear','both-blocked','shadows-off','sampled','hard'];

export function verifyLocalEmitterOutputs({manifest,seed,report,outputs}){
  const wet=manifest.primaryWater===true,stride=wet?1024:384,capacity=wet?4:1;
  const ls=manifest.layouts,pixel=ls[wet?'SpecularContinuationPixel':'SpecularCompactPixel'];
  const at=(layout,name)=>{const m=layout.members.find(m=>m.name===name);assert.ok(m);return m.offset;};
  assert.equal(manifest.bytesPerPixel,stride);assert.equal(pixel.stride,stride);assert.equal(seed.length,64*stride);
  const parent=wet?at(pixel,'parent'):0,pl=ls.SpecularContinuationParent,leaf=ls.SpecularContinuationLeaf;
  const first=wet?parent+at(pl,'leaves'):at(pixel,'leaf'),hit=at(leaf,'hit');
  const colors=Array.from({length:capacity},(_,i)=>first+i*leaf.stride+at(leaf,'color'));
  assert.equal(report.passed,true);assert.equal(report.resourcesDestroyed,28);
  assert.deepEqual(report.cases.map(c=>c.name),names);const states=[];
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
export async function readLocalEmitterExecution(directory){
  const read=name=>readFile(resolve(directory,'probe',name)),json=async name=>JSON.parse(await read(name));
  const owner=JSON.parse(await readFile(resolve(directory,'owner.json')));assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const report=await json('report.json');assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.enabledLimits.maxStorageBuffersPerShaderStage,8);
  const execution=await json('execution-report.json');assert.deepEqual(execution,report.execution);
  for(const record of report.records)assert.equal(sha(await read(record.label+'.wgsl')),record.sha256);
  const outputs={};for(const name of names)outputs[name]=Object.fromEntries(await Promise.all(
    ['canonical','candidate'].map(async role=>[role,await read('execution-'+name+'-'+role+'.bin')])));
  return verifyLocalEmitterOutputs({manifest:await json('candidate-manifest.json'),seed:await read('execution-seed.f32.bin'),report:execution,outputs});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,3);console.log(JSON.stringify(await readLocalEmitterExecution(process.argv[2]),null,2));
}
