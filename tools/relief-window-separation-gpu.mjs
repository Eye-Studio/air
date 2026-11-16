import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {hoistReliefWindowSeparation} from '../shaders/webgpu/relief-window-separation-hoist.mjs';
import {buildMemoRootRecords} from './helpers/point-statistics-memo-pair-fixture.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,input,out){
  await mkdir(out);
  const floats=async name=>{const b=await readFile(join(input,name));return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));};
  const uniforms=await floats('frame.bin'),field=await floats('logical.bin');
  assert.equal(uniforms.byteLength,512);assert.equal(field[0],4);
  const records=buildMemoRootRecords(field),count=records.length/8;
  const pins={};
  const save=async(name,value)=>{
    const b=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),b,{flag:'wx'});
    pins[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};
  };
  await save('frame.bin',uniforms);await save('logical.bin',field);await save('records.bin',records);
  const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
  const source=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,
    worldGeometry:true,globalRelief:true,lineLighting:false,primaryWater:false}).files['direct-lighting.wgsl'];
  const entry=`
@group(1) @binding(30) var<storage,read> airRootInputs:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> airRootResults:array<vec4f>;
@compute @workgroup_size(1)
fn airRootMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&airRootInputs)/2u){return;}
  let p=airRootInputs[gid.x*2u];let ray=airRootInputs[gid.x*2u+1u];
  let root=intersectGlobalReliefDistance(p.xyz,ray.xyz,0.01,ray.w);
  airRootResults[gid.x]=vec4f(root,0.0,0.0,1.0);
}`;
  const candidate=hoistReliefWindowSeparation(source,selector.functionRange),outputs={};
  for(const [name,s]of Object.entries({canonical:source,candidate,control:candidate})){
    const selectedEntry=name==='control'
      ?entry.replace('p.xyz,ray.xyz,0.01,ray.w','p.xyz,ray.xyz,0.01,0.01'):entry;
    if(name==='control')assert.notEqual(selectedEntry,entry);
    const code=selector.selectStageModuleSource(s+selectedEntry,'airRootMain');
    await save(name+'.wgsl',code);
    const result=await runTerrainStorageProbe(dawn,{source:code,entryPoint:'airRootMain',
      uniforms,field,input:records,outputBytes:count*16,workgroups:count});
    outputs[name]=result.bytes;await save(name+'.bin',result.bytes);
    await save(name+'-diagnostics.json',{errors:result.errors,diagnostics:result.diagnostics});
  }
  assert.deepEqual(outputs.candidate,outputs.canonical);
  let positive=0,misses=0,controlChanged=0;
  for(let i=0;i<count;i++){
    const root=outputs.canonical.readFloatLE(i*16);
    assert.ok(Number.isFinite(root));assert.equal(outputs.canonical.readFloatLE(i*16+12),1);
    if(root>=0)positive++;else{assert.equal(root,-1);misses++;}
    if(outputs.control.readUInt32LE(i*16)!==outputs.canonical.readUInt32LE(i*16))controlChanged++;
  }
  assert.ok(positive>0&&misses>0&&controlChanged>0);
  await save('report.json',{passed:true,count,positive,misses,controlChanged,pins,
    scope:'Controlled real v4 relief roots only; no v1-v3, full-frame or performance acceptance'});
  console.log(JSON.stringify({passed:true,count,positive,misses,controlChanged}));
}
const [dawn,input,destination,child]=process.argv.slice(2);
assert.ok(dawn&&input&&destination);
if(child==='child')await run(resolve(dawn),resolve(input),resolve(destination));
else{
  const out=resolve(destination),logs={stdout:[],stderr:[]};await mkdir(out);
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(input),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(name,bytes){logs[name].push(bytes);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
