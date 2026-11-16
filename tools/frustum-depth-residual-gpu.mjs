import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadArchivedFrustumDepth} from './analyze-frustum-depth-residual.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
async function run(dawn,out){
  await mkdir(out);const f=loadArchivedFrustumDepth(),width=f.u[0],height=f.u[1],stride=Math.ceil(width*16/256)*256;
  const points=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const at=y*stride+x*16;
    if(!f.a.subarray(at,at+16).equals(f.b.subarray(at,at+16)))points.push(x,y,f.a.readFloatLE(at+12),f.b.readFloatLE(at+12));
  }
  const input=new Float32Array(points),h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
  const entry=`
@group(1) @binding(30) var<storage,read> airDepthInputs:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> airDepthResults:array<vec4f>;
@compute @workgroup_size(64)
fn airDepthMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&airDepthInputs)){return;}
  let p=airDepthInputs[gid.x];let pixel=vec2i(p.xy);
  let rd=proCameraRay(proScreenUv(pixel,vec2u(uResolution())),vec2f(0.0),0.0);
  let origin=uCamPos();
  airDepthResults[gid.x]=vec4f(globalReliefField(origin+rd*p.z),
    globalReliefField(origin+rd*p.w),globalReliefField(origin+rd*(p.w+1.0)),1.0);
}`;
  const source=s.selectStageModuleSource(f.source+entry,'airDepthMain'),pins={};
  const save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  await save('source.wgsl',source);await save('input.bin',input);await save('uniforms.bin',f.u);await save('field.bin',f.field);
  const result=await runTerrainStorageProbe(dawn,{source,entryPoint:'airDepthMain',uniforms:f.u,field:f.field,
    input,outputBytes:input.byteLength,workgroups:Math.ceil(input.length/4/64)});
  await save('output.bin',result.bytes);
  const stats={scalarMaxAbs:0,meshMaxAbs:0,scalarAbove5cm:0,meshAbove5cm:0,shiftedControlChanged:0};
  for(let at=0;at<result.bytes.length;at+=16){
    const a=result.bytes.readFloatLE(at),b=result.bytes.readFloatLE(at+4),control=result.bytes.readFloatLE(at+8);
    assert.ok([a,b,control].every(Number.isFinite));assert.equal(result.bytes.readFloatLE(at+12),1);
    stats.scalarMaxAbs=Math.max(stats.scalarMaxAbs,Math.abs(a));stats.meshMaxAbs=Math.max(stats.meshMaxAbs,Math.abs(b));
    if(Math.abs(a)>.05)stats.scalarAbove5cm++;if(Math.abs(b)>.05)stats.meshAbove5cm++;
    if(result.bytes.readUInt32LE(at+4)!==result.bytes.readUInt32LE(at+8))stats.shiftedControlChanged++;
  }
  assert.ok(stats.shiftedControlChanged>0);
  await save('report.json',{passed:true,count:input.length/4,stats,errors:result.errors,diagnostics:result.diagnostics,
    sourceArchives:f.sourceArchives,pins,ordinaryAccepted:false,
    scope:'Actual canonical GPU field at archived scalar/raster primary depths; not continuous mesh accuracy, first root, final image or FPS acceptance'});
  console.log(JSON.stringify({passed:true,count:input.length/4,stats}));
}
const[dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
if(child==='child')await run(resolve(dawn),resolve(destination));
else{
  const out=resolve(destination),logs={stdout:[],stderr:[]};await mkdir(out);
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(name,bytes){logs[name].push(bytes);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
