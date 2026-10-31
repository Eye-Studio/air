import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {decodeTransportWorkload} from './candidates/transport-workload-binary.mjs';
import {buildActualReliefReplay} from './candidates/actual-relief-replay.mjs';
import {applyBlendERPDirectionalSource} from './candidates/blend-erp-directional.mjs';
import {applyReliefParentHeightReuseSource,RELIEF_PARENT_HEIGHT_REUSE_REVISION} from './candidates/relief-parent-height-reuse.mjs';

const [workload,destination,...extra]=process.argv.slice(2);
if(!workload||!destination||extra.length)throw Error('Expected captured workload and isolated served directory');
const stored=await readFile(resolve(workload));
const bytes=workload.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:128*1024*1024}):stored;
const capture=await decodeTransportWorkload(bytes);
// The saved capture predates the published composed-bound policy. Both arms
// receive that same policy; only candidate reuses the same-position sample.
const reference=await buildActualReliefReplay(capture,{sourceTransform:applyBlendERPDirectionalSource});
const candidate=await buildActualReliefReplay(capture,{sourceTransform:(source,range)=>
 applyReliefParentHeightReuseSource(applyBlendERPDirectionalSource(source,range),range)});
function uninstrument(source){
 for(const anchor of ['capturedReliefQueries++;','f32(capturedReliefQueries)'])
  if(source.split(anchor).length!==2)throw Error('Counter stripping anchor drift');
 return source.replace('capturedReliefQueries++;','').replace('f32(capturedReliefQueries)','0.0');
}
const target=join(resolve(destination),'tests');await mkdir(target,{recursive:true});
const payload={shader:new TextEncoder().encode(uninstrument(candidate.source)),
 reference:new TextEncoder().encode(uninstrument(reference.source)),
 rays:new Uint8Array(candidate.rays.buffer),pixels:new Uint8Array(candidate.pixelIds.buffer),
 uniforms:candidate.uniforms,relief:candidate.relief};
const assets={};
for(const[name,data]of Object.entries(payload)){
 const sha256=createHash('sha256').update(data).digest('hex');
 const path=`actual-relief-${name}.${sha256.slice(0,12)}.bin`;
 await writeFile(join(target,path),data);assets[name]={path,bytes:data.length,sha256};
}
const manifest={workloadSHA256:createHash('sha256').update(bytes).digest('hex'),
 sourceFrame:capture.metadata,assets,candidate:'parent-height-reuse',
 candidateRevision:RELIEF_PARENT_HEIGHT_REUSE_REVISION,entryPoint:candidate.entryPoint,
 rayCount:candidate.rays.length/8,directionMode:'captured',dispatchMapping:candidate.dispatchMapping,
 scope:'Uninstrumented actual captured reflected root queries, current published composed bounds in BOTH arms. Query-count output intentionally zero. Not full scene, normals, Solar transport or FPS.'};
await writeFile(join(target,'actual-relief-replay.json'),JSON.stringify(manifest,null,2));
let page=await readFile(new URL('../tests/actual-relief-replay-gpu.html',import.meta.url),'utf8');
const allowed="['parent-erp','blend-erp','solar-parent-erp']";
if(page.split(allowed).length!==2)throw Error('Replay allowlist drift');
page=page.replace(allowed,"['parent-height-reuse']");
function replaceOnce(before,after){
 if(page.split(before).length!==2)throw Error('GPU harness anchor drift: '+before);
 page=page.replace(before,after);
}
replaceOnce('const buffers=[];let device;','const buffers=[];let device;let scopeOpen=false;');
replaceOnce("device.pushErrorScope('validation');","device.pushErrorScope('validation');scopeOpen=true;");
page=page.replaceAll('GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC)',
 'GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST)');
replaceOnce("show('Executing captured rays');const encoder=device.createCommandEncoder();",
 `show('Executing captured rays');
  const poison=new Uint32Array(size/4).fill(0xa5a5a5a5);
  for(const target of [result,read,referenceResult,referenceRead])if(target)device.queue.writeBuffer(target,0,poison);
  const encoder=device.createCommandEncoder();`);
// Both success paths close their scopes. Failure must also collect validation
// errors rather than accepting a poisoned/prior successful readback.
page=page.replaceAll('const error=await device.popErrorScope();',
 'const error=await device.popErrorScope();scopeOpen=false;');
replaceOnce('finally{for(const buffer of buffers)buffer.destroy();device?.destroy();button.disabled=false;}',
 `finally{if(device){await device.queue.onSubmittedWorkDone().catch(()=>{});
   if(scopeOpen){const error=await device.popErrorScope();if(error)report.errors.push(error.message);}
   for(const buffer of buffers)buffer.destroy();device.destroy();}
   show(report.status==='PASS'?'Complete':'Failed');button.disabled=false;}`);
await writeFile(join(target,'actual-relief-replay-gpu.html'),page);
await copyFile(new URL('./candidates/actual-relief-result-summary.mjs',import.meta.url),join(target,'actual-relief-result-summary.mjs'));
let timing=await readFile(new URL('./candidates/time-relief-query-pair.mjs',import.meta.url),'utf8');
timing=timing.replaceAll('Isolated instrumented root-query','Isolated uninstrumented captured root-query');
await writeFile(join(target,'time-relief-query-pair.mjs'),timing);
console.log(JSON.stringify({target,rayCount:manifest.rayCount,assets,scope:manifest.scope}));
