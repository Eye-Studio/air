import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {addPointPairV3FastPath} from '../shaders/webgpu/point-pair-v3-fast-path.mjs';
import {buildMemoRootRecords} from './helpers/point-statistics-memo-pair-fixture.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,v3Path,v4Path,uniformPath,out){
  await mkdir(out);
  const floats=async path=>{const b=await readFile(path);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));};
  const fields=[await floats(v3Path),await floats(v4Path)],uniforms=await floats(uniformPath);
  assert.deepEqual(fields.map(f=>f[0]),[3,4]);assert.equal(uniforms.byteLength,512);
  const input=buildMemoRootRecords(fields[1]),count=input.length/8;
  const pins={},save=async(name,value)=>{
    const b=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),b,{flag:'wx'});
    pins[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};
  };
  const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
  const graph=h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),{
    maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false,
    reliefSourceCapability:'point-pair-v3-v4',lineLighting:false,
  });
  const canonical=graph.files['direct-lighting.wgsl'],candidate=addPointPairV3FastPath(canonical,s);
  const entry=`
@group(1) @binding(30) var<storage,read> airRootInputs:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> airRootResults:array<vec4f>;
@compute @workgroup_size(1)
fn airRootMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&airRootInputs)/2u){return;}
  let p=airRootInputs[gid.x*2u];let ray=airRootInputs[gid.x*2u+1u];
  let root=intersectGlobalReliefDistance(p.xyz,ray.xyz,0.01,ray.w);
  airRootResults[gid.x*2u]=vec4f(root,0.0,0.0,1.0);
  let tangent=min(length(ray.xyz),length(cross(normalize(p.xyz-uBodyCenter()),ray.xyz)));
  airRootResults[gid.x*2u+1u]=globalReliefTraceSample(p.xyz,ray.xyz,tangent);
}`;
  await save('frame.bin',uniforms);await save('records.bin',input);
  const programs={canonical:s.selectStageModuleSource(canonical+entry,'airRootMain'),
    candidate:s.selectStageModuleSource(candidate+entry,'airRootMain'),
    control:s.selectStageModuleSource(candidate+entry.replace('p.xyz,ray.xyz,0.01,ray.w','p.xyz,ray.xyz,0.01,0.01'),'airRootMain')};
  for(const[name,code]of Object.entries(programs))await save(name+'.wgsl',code);
  const results=[];
  for(const field of fields){
    const version=field[0],outputs={};await save(`field-v${version}.bin`,field);
    for(const[name,code]of Object.entries(programs)){
      const result=await runTerrainStorageProbe(dawn,{source:code,entryPoint:'airRootMain',uniforms,field,input,
        outputBytes:count*32,workgroups:count});
      outputs[name]=result.bytes;await save(`v${version}-${name}.bin`,result.bytes);
      await save(`v${version}-${name}-diagnostics.json`,{errors:result.errors,diagnostics:result.diagnostics});
    }
    assert.deepEqual(outputs.candidate,outputs.canonical,`v${version} root/sample equality`);
    let positive=0,misses=0,controlChanged=0;
    for(let i=0;i<count;i++){
      const root=outputs.canonical.readFloatLE(i*32);assert.ok(Number.isFinite(root));
      if(root>=0)positive++;else{assert.equal(root,-1);misses++;}
      for(let j=0;j<8;j++)assert.ok(Number.isFinite(outputs.canonical.readFloatLE(i*32+j*4)));
      if(outputs.control.readUInt32LE(i*32)!==outputs.canonical.readUInt32LE(i*32))controlChanged++;
    }
    assert.ok(positive>0&&misses>0&&controlChanged>0);
    results.push({version,count,positive,misses,controlChanged});
  }
  await save('report.json',{passed:true,results,pins,
    scope:'Recorded pair/single packet roots and trace samples; not full-frame, shader startup or performance acceptance'});
  console.log(JSON.stringify({passed:true,results}));
}
const[dawn,v3,v4,uniforms,destination,child]=process.argv.slice(2);assert.ok(dawn&&v3&&v4&&uniforms&&destination);
if(child==='child')await run(resolve(dawn),resolve(v3),resolve(v4),resolve(uniforms),resolve(destination));
else{
  const out=resolve(destination),logs={stdout:[],stderr:[]};await mkdir(out);
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(v3),resolve(v4),resolve(uniforms),join(out,'probe'),'child'],
    {deadlineMs:120000,onOutput(name,bytes){logs[name].push(bytes);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
