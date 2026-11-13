import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {bruteStaticMesh} from './static-mesh-query-gpu.mjs';

export async function run(directory){
  const meta=JSON.parse(await readFile(join(directory,'fixture.json')));
  if(meta.rasterBias?.constant!==0||meta.rasterBias?.slope!==0)
    throw Error('Independent footprint diagnostic requires zero raster bias');
  const floats=async name=>{const b=await readFile(join(directory,name));return Float32Array.from({length:b.length/4},(_,i)=>b.readFloatLE(i*4));};
  const packet={...meta.packet,data:await floats('packet.bin')},points=await floats('positions.bin');
  const result=await floats('result.bin'),m=meta.frame.matrix,n=meta.resolution;
  const rows=[0,1,2].map(k=>[m[k],m[k+4],m[k+8]]);
  const lengths=rows.map(row=>row.reduce((s,v)=>s+v*v,0));
  const dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0);
  const local=q=>[0,1,2].map(k=>rows.reduce((s,row,i)=>s+row[k]*(q[i]-m[12+i])/lengths[i],0));
  const records=[];
  for(let i=0;i<128;i++){
    const p=points.subarray(i*4,i*4+3),q=rows.map((row,k)=>dot(row,p)+m[12+k]);
    const pixel=[(q[0]*.5+.5)*n-.5,(-q[1]*.5+.5)*n-.5],base=pixel.map(Math.floor);
    const blend=pixel.map((v,k)=>v-base[k]);let reference=0;const taps=[];
    for(let y=0;y<2;y++)for(let x=0;x<2;x++){
      const target=[2*(base[0]+x+.5)/n-1,1-2*(base[1]+y+.5)/n,0];
      const origin=local(target),direction=meta.sun.map(v=>-v);
      const hit=bruteStaticMesh(packet,Float32Array.from([...origin,.001,...direction,meta.frame.depthRangeMeters]));
      const depth=hit.t>0?hit.t*Math.sqrt(lengths[2]):1;
      const lit=q[2]<=depth?1:0,weight=(x?blend[0]:1-blend[0])*(y?blend[1]:1-blend[1]);
      reference+=lit*weight;taps.push({depth,lit,weight,triangle:hit.triangle});
    }
    records.push({name:meta.expected[i].name,central:meta.expected[i].visibility,
      gpu:result[i*2+1],footprint:reference,error:Math.abs(reference-result[i*2+1]),taps});
  }
  const report={scope:'CPU triangle rays at PCF texel centers; diagnostic only, not visibility acceptance',
    maximumFilterDifference:Math.max(...records.map(r=>r.error)),
    centralDisagreements:records.filter(r=>r.central!==r.gpu).length,records};
  await writeFile(join(directory,'footprint-report.json'),JSON.stringify(report,null,2));
  return {maximumFilterDifference:report.maximumFilterDifference,centralDisagreements:report.centralDisagreements};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv[2]).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
