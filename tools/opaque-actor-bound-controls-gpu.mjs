import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {buildViewLodRayFixture} from './helpers/view-lod-ray-fixture.mjs';
import {withOpaqueActorTraceBound} from './candidates/opaque-actor-trace-bound.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
export async function controlsFixture(){
  const f=await buildViewLodRayFixture(),window={};
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector,full=withOpaqueActorTraceBound(f.canonicalSource,selector);
  const source=selector.selectStageModuleSource(full+`
@group(1) @binding(30) var<storage,read> qaBoundPositions:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> qaBoundOutput:array<vec4f>;
@compute @workgroup_size(8) fn qaBoundControls(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=3u||gid.y!=0u||gid.z!=0u){return;}
 let result=qaOpaqueActorBound(qaBoundPositions[gid.x].xyz);
 qaBoundOutput[gid.x]=vec4f(result,1.0,0.0);
}`,'qaBoundControls');
  const u=new Float32Array(Uint8Array.from(f.uniforms).buffer),field=new Float32Array(Uint8Array.from(f.field).buffer),cam=Array.from(u.slice(4,7));
  const radial=cam.map((v,k)=>v-u[56+k]),n=Math.hypot(...radial),below=cam.map((v,k)=>v+radial[k]/n*(field[4]-u[59]-100));
  const input=Float32Array.from([...cam,0,1e8,0,0,0,...below,0]),farCamera=u.slice(),farAnchor=field.slice();farCamera[4]=1e8;farAnchor[field[15]+4]=1e8;
  return{source,input,cases:[{name:'normal',uniforms:u,field},{name:'far-camera',uniforms:farCamera,field},{name:'far-anchor',uniforms:u,field:farAnchor}]};
}
async function run(dawn,out){
  await mkdir(out);const f=await controlsFixture(),save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  await save('source.wgsl',f.source);await save('positions.bin',f.input);const records=[];
  for(const c of f.cases){
    const r=await runTerrainStorageProbe(dawn,{source:f.source,entryPoint:'qaBoundControls',uniforms:c.uniforms,field:c.field,input:f.input,outputBytes:6*16,workgroups:1});
    await save(c.name+'.bin',r.bytes);await save(c.name+'-uniforms.bin',c.uniforms);
    for(let i=0;i<3;i++){
      const bound=r.bytes.readFloatLE(i*16),reach=r.bytes.readFloatLE(i*16+4);assert.equal(r.bytes.readFloatLE(i*16+8),1);
      if(c.name==='normal'&&i===0)assert.ok(bound>1&&bound<2&&reach>1);else assert.equal(bound,-1);
    }
    for(let at=3*16;at<r.bytes.length;at+=4)assert.equal(r.bytes.readUInt32LE(at),0xdeadbeef);
    records.push({name:c.name,diagnostics:r.diagnostics,errors:r.errors});
  }
  await save('report.json',{records,ordinaryAccepted:false});
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const[dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
  if(child==='child')await run(resolve(dawn),resolve(destination));
  else{const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],{deadlineMs:90000,onOutput:(n,b)=>logs[n].push(b)});
    for(const[n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
