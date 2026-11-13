import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
export async function attributeTightAdaptive({exactParentRange=false}={}){
 if(typeof exactParentRange!=='boolean')throw TypeError('Exact parent attribution must be explicit boolean');
 const archive=exactParentRange?'relief-exact-parent-adaptive-20261114':'relief-tight-adaptive-20261114';
 const a=unzipSync(await readFile(new URL('../docs/evidence/'+archive+'/gpu.zip',import.meta.url)));
 const e=loadRocketEvidence(new URL('../docs/evidence/relief-portable-full-mix-20261112/',import.meta.url),[]);
 const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
 const uniform=e.blob(e.archive.cases.field.files['probe/uniform.bin']);
 const bytes=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
 const field=new Float32Array(Uint8Array.from(bytes).buffer),u=i=>uniform.readFloatLE(i*4);
 const model=buildComposedReliefEnvelope(field,{affineVertical:true,heightPolynomial:true,supportCrossings:true,
  stablePointAngles:true,finiteParentLongitude:true,tightSmoothstep:true});
 const rays=JSON.parse(Buffer.from(a['adaptive-rays.json'])),counts={},widths=Array.from({length:8},()=>[]);let compared=0;
 for(let batch=0;batch<8;batch++){
  const tickets=JSON.parse(Buffer.from(a['adaptive-ticket-'+batch+'.json'])),raw=Buffer.from(a['adaptive-work-'+batch+'.bin']);
  for(let i=0;i<tickets.length;i++){
   const ticket=tickets[i],ray=rays[ticket.ray],at=i*96;
   const b=model.querySegment({cameraPosition:[u(4),u(5),u(6)],bodyCenter:[u(56),u(57),u(58)],bodyRadius:u(89),cameraHeight:u(59),
    origin:ray.origin,direction:ray.direction,t0:ticket.lo,t1:ticket.hi});
   const cpu=b.status==='unknown'?'unknown':b.field.min>0?'positive':b.field.max<0?'negative':'straddling';
   const gpu=raw.readUInt32LE(at+64)===0?'unknown':raw.readFloatLE(at)>0?'positive':raw.readFloatLE(at+4)<0?'negative':'straddling';
   counts[gpu+'/'+cpu]=(counts[gpu+'/'+cpu]??0)+1;compared++;
   if(gpu==='unknown'||b.status==='unknown')continue;
   const bounds=[b.field,b.parent,b.altitude,b.mask,b.actor.height,b.actor.weight,b.camera.height,b.camera.weight];
   bounds.forEach((v,k)=>{
    const cpuWidth=v.max-v.min,gpuWidth=raw.readFloatLE(at+k*8+4)-raw.readFloatLE(at+k*8);
    if(cpuWidth>0)widths[k].push(gpuWidth/cpuWidth);
   });
  }
 }
 const channels=['field','parent','altitude','mask','actorHeight','actorWeight','cameraHeight','cameraWeight'];
 return {compared,counts,widthRatios:Object.fromEntries(widths.map((values,k)=>{
  values.sort((a,b)=>a-b);return [channels[k],{count:values.length,min:values[0]??null,median:values[Math.floor(values.length/2)]??null,max:values.at(-1)??null}];})),
  gpuAlreadyAffine:Buffer.from(a['radial.wgsl']).toString().includes('let vertical=airIvAffineVertical('),
  ...(exactParentRange?{exactParentRange:true}:{}),
  scope:'CPU/GPU operation-model comparison on identical recorded tickets, not proof of causal frame-time gain or source/compiler equivalence'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const[out,mode]=process.argv.slice(2);if(mode!==undefined&&mode!=='--exact-parent')throw Error('Unknown attribution mode');
 await mkdir(out);const result=await attributeTightAdaptive({exactParentRange:mode==='--exact-parent'});
 await writeFile(join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
