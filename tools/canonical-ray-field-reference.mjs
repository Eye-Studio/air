import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';

export function measureCanonicalRayFieldReference(fieldBytes,uniformBytes,rayBytes,{supportCrossings=false,heightPolynomial=false,
 stablePointAngles=false,finiteParentLongitude=false,subdivisions=1,tightSmoothstep=false}={}){
 if(!Number.isSafeInteger(subdivisions)||subdivisions<1||subdivisions>64)throw RangeError('Bounded segment subdivisions');
 const field=new Float32Array(Uint8Array.from(fieldBytes).buffer),u=Buffer.from(uniformBytes),raw=Buffer.from(rayBytes);
 if(u.length!==496||raw.length!==176*96)throw RangeError('Recorded frame and175ray records required');
 const get=i=>u.readFloatLE(i*4),start=performance.now(),owner=buildComposedReliefEnvelope(field,
  {supportCrossings,heightPolynomial,stablePointAngles,finiteParentLongitude,tightSmoothstep}),preparedMs=performance.now()-start;
 const rows=[],queryStart=performance.now();
 for(let i=0;i<175;i++){
  const o=i*96,v=offset=>[0,1,2].map(k=>raw.readFloatLE(o+offset+k*4));
  const args={cameraPosition:[get(4),get(5),get(6)],bodyCenter:[get(56),get(57),get(58)],bodyRadius:get(89),cameraHeight:get(59),
   origin:v(16),direction:v(80),t0:Math.max(0,raw.readFloatLE(o+40)),t1:raw.readFloatLE(o+44)};
  let result;
  for(let j=0;j<subdivisions;j++){
   const part=owner.querySegment({...args,t0:args.t0+(args.t1-args.t0)*j/subdivisions,t1:args.t0+(args.t1-args.t0)*(j+1)/subdivisions});
   if(part.status==='unknown'){result=part;break;}
   result=result?{status:'bounded',field:{min:Math.min(result.field.min,part.field.min),max:Math.max(result.field.max,part.field.max)}}:part;
  }
  rows.push({index:i,status:result.status,reason:result.reason??null,field:result.field??null,
   positive:result.status==='bounded'&&result.field.min>0});
 }
 return {preparedMs,queryMs:performance.now()-queryStart,supportCrossings,heightPolynomial,rows,positive:rows.filter(r=>r.positive).length,
  ...(stablePointAngles||finiteParentLongitude?{sourcePolicy:{stablePointAngles,finiteParentLongitude}}:{}),
  ...(subdivisions>1?{subdivisions}:{}),
  ...(tightSmoothstep?{tightSmoothstep}:{}),
  unknown:rows.filter(r=>r.status==='unknown').length,sourceCoverageCertified:false,gpuCertified:false,
  scope:stablePointAngles||finiteParentLongitude
   ?'CPU changed-angle source candidate model on recorded baseline GPU shell segments; not candidate GPU source/image equivalence, continuous coverage or runtime/FPS acceptance.'
   :'CPU canonical composed-field model on recorded GPU shell segments; endpoints are observations, not derived outward segment coverage. Not runtime/FPS acceptance.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [out]=process.argv.slice(2);await mkdir(out);
 const archive=async n=>unzipSync(await readFile(new URL('../docs/evidence/'+n+'/gpu.zip',import.meta.url)));
 const observed=await archive('solar-history-observed-view-20261113'),rays=await archive('canonical-ray-bounds-20261114');
 const result=Object.fromEntries([['strict',{}],['crossing-polynomial',{supportCrossings:true,heightPolynomial:true}],
  ['finite-angle-source-candidate',{supportCrossings:true,heightPolynomial:true,stablePointAngles:true,finiteParentLongitude:true}],
  ['finite-angle-subdivided',{supportCrossings:true,heightPolynomial:true,stablePointAngles:true,finiteParentLongitude:true,subdivisions:32}],
  ['finite-angle-tight-polynomial',{supportCrossings:true,heightPolynomial:true,stablePointAngles:true,finiteParentLongitude:true,tightSmoothstep:true}]].map(([name,options])=>
  [name,measureCanonicalRayFieldReference(observed['global-relief.bin'],rays['uniforms.bin'],rays['output.bin'],options)]));
 await writeFile(join(out,'result.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify(Object.fromEntries(Object.entries(result).map(([name,r])=>[name,{...r,rows:undefined,
  reasons:r.rows.reduce((a,row)=>(a[row.reason??row.status]=(a[row.reason??row.status]||0)+1,a),{})}]))));
}
