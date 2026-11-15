import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

export function analyzeGrazing(u,baseline,covered){
  const width=u[0],height=u[1],stride=Math.ceil(width*16/256)*256;
  assert.equal(baseline.length,stride*height*4);assert.equal(covered.length,baseline.length);
  const thresholds=[0,.05,.1,.15,.2,.3,.4,.5,.7],rows=thresholds.map(minCosine=>({minCosine,depth:[],maxNormalDisplacement:0}));
  let changed=0;
  const scale=Math.tan(u[7]*Math.PI/360);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const at=y*stride+x*16;
    if(baseline.subarray(at,at+16).equals(covered.subarray(at,at+16)))continue;
    changed++;
    const uv=[(x+.5-width/2)/height,-(y+.5-height/2)/height];
    const rd=[0,1,2].map(k=>u[72+k]+scale*(u[76+k]*uv[0]+u[80+k]*uv[1]));
    const normal=[0,1,2].map(k=>covered.readFloatLE(at+k*4)),n=Math.hypot(...rd),nl=Math.hypot(...normal);
    const cosine=Math.abs(normal.reduce((s,v,k)=>s+v*rd[k],0)/(n*nl));
    const error=Math.abs(covered.readFloatLE(at+12)-baseline.readFloatLE(at+12));
    assert.ok(Number.isFinite(error)&&Number.isFinite(cosine));
    for(const row of rows)if(cosine>=row.minCosine){row.depth.push(error);row.maxNormalDisplacement=Math.max(row.maxNormalDisplacement,error*cosine);}
  }
  return {changed,rows:rows.map(({depth,...row})=>{
    depth.sort((a,b)=>a-b);return {...row,retained:depth.length,retainedFraction:depth.length/changed,
      medianDepthDifference:depth[Math.floor((depth.length-1)*.5)]??null,
      p95DepthDifference:depth[Math.floor((depth.length-1)*.95)]??null,maxDepthDifference:depth.at(-1)??null};
  }),scope:'Archived single-view attribution only. Cosine rejection is not a depth or first-root certificate.',ordinaryAccepted:false};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [archive,output]=process.argv.slice(2);assert.ok(archive&&output);
  const zip=readFileSync(archive),files=unzipSync(zip),read=n=>Buffer.from(files['probe/'+n]);
  const u=new Float32Array(Uint8Array.from(read('uniforms.bin')).buffer);
  const report={archiveSHA256:createHash('sha256').update(zip).digest('hex'),...analyzeGrazing(u,read('canonical.bin'),read('covered.bin'))};
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));
}
