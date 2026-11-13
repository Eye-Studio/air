import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import assert from 'node:assert/strict';
export async function measureSceneContentCost(source,{iterations=12}={}){
 if(!Number.isSafeInteger(iterations)||iterations<1||iterations>100)throw RangeError('Bounded CPU samples required');
 const results=[];
 for(const triangles of [0,4096,100000])for(const tracked of [false,true]){
  const window={EngineTerrainGpuPacket:{CAPACITY_BYTES:64,pack(){},packDisabled:()=>new Float32Array(16),
   createUploadState:()=>({update(){},stats(){return {};}})},
   EngineWaterGpuPacket:{CAPACITY_BYTES:128,packDisabled:()=>new Float32Array(32),pack(){throw Error('Unexpected water');}}};
  vm.runInNewContext(source,{window,Float32Array,GPUBufferUsage:{STORAGE:128,COPY_DST:8}});
  const owner=window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers({createBuffer:d=>({...d,destroy(){}}),queue:{writeBuffer(){}}},{maxSpheres:1});
  try{
   if(tracked)owner.enableContentTracking();const scene={sphereCount:0};
   if(triangles){const nodeCount=triangles*2-1,triangleOffset=nodeCount*8;
    scene.characterShadowBvh={triCount:triangles,nodeCount,triangleOffset,data:new Float32Array(triangleOffset+triangles*16).fill(7)};}
   owner.setScene({},scene);const identity=owner.getContentIdentity();
   for(let i=0;i<3;i++)owner.setScene({},scene);
   const samples=[];for(let i=0;i<iterations;i++){
    const start=performance.now();owner.setScene({},scene);samples.push(performance.now()-start);
    if(tracked)assert.equal(owner.getContentIdentity(),identity);
   }
   const sorted=samples.slice().sort((a,b)=>a-b);
   results.push({triangles,tracked,payloadBytes:scene.characterShadowBvh?.data.byteLength??0,
    retainedBytes:owner.getContentTrackingStatus().bytes,samples,medianMs:sorted[Math.floor(sorted.length/2)],maxMs:sorted.at(-1)});
  }finally{owner.dispose();}
 }
 return {sourceSha256:createHash('sha256').update(source).digest('hex'),iterations,results,
  scope:'CPU setScene with no-op queue only; isolates packing/content tracking, excludes actual WebGPU upload, renderer/FPS and browser qualification'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const[out]=process.argv.slice(2);await mkdir(out);const source=await readFile(new URL('../rhi/webgpu-scene-buffers.js',import.meta.url),'utf8');
 const result=await measureSceneContentCost(source);await writeFile(join(out,'source.js'),source);
 await writeFile(join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result.results.map(({samples,...r})=>r)));
}
