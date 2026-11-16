import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function loadArchivedFrustumDepth(){
  const parentBytes=readFileSync(new URL('../docs/evidence/raster-seed-terrain-20261115.zip',import.meta.url));
  const bytes=readFileSync(new URL('../docs/evidence/raster-seed-frustum-20261115.zip',import.meta.url));
  assert.equal(sha(parentBytes),'8b00d93566c84c003dcccfdcbac26806f795f963354fc3b076f824f9a9d23b15');
  assert.equal(sha(bytes),'eac5d1eaa6fab7228f4ba87b1e80a0fa9b6ab9317a124b44ce111d3787d6a081');
  const parent=unzipSync(parentBytes),files=unzipSync(bytes),manifest=JSON.parse(Buffer.from(files['manifest.json']));
  const read=n=>Buffer.from(files[n]??parent[n]);
  for(const[name,pin]of Object.entries(manifest.references))assert.equal(sha(read(name)),pin);
  const u=new Float32Array(Uint8Array.from(read('probe/uniforms.bin')).buffer);
  const field=new Float32Array(Uint8Array.from(read('probe/field.bin')).buffer);
  const a=read('probe/canonical.bin'),b=read('probe/covered.bin');
  return {u,field,a,b,source:read('probe/canonical.wgsl').toString(),
    sourceArchives:{parent:sha(parentBytes),frustum:sha(bytes)}};
}
export function analyzeFrustumDepthResidual(){
  const {u,field,a,b,sourceArchives}=loadArchivedFrustumDepth(),surface=createPackedReliefSurface(field);
  const width=u[0],height=u[1],stride=Math.ceil(width*16/256)*256,scale=Math.tan(u[7]*Math.PI/360);
  assert.equal(a.length,stride*height*4);assert.equal(b.length,a.length);
  const frame={cameraPosition:Array.from(u.slice(4,7)),bodyCenter:Array.from(u.slice(56,59)),bodyRadius:u[89],cameraHeight:u[59]};
  const rows=[];let aboveDepth=0,aboveNormal=0,maxNormal=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const at=y*stride+x*16;if(a.subarray(at,at+16).equals(b.subarray(at,at+16)))continue;
    const scalar=a.readFloatLE(at+12),mesh=b.readFloatLE(at+12);
    assert.ok(scalar>0&&mesh>0&&Number.isFinite(scalar)&&Number.isFinite(mesh));
    const uv=[(x+.5-width/2)/height,-(y+.5-height/2)/height];
    const ray=[0,1,2].map(k=>u[72+k]+scale*(u[76+k]*uv[0]+u[80+k]*uv[1]));
    const length=Math.hypot(...ray),rd=ray.map(v=>v/length),normal=[0,1,2].map(k=>b.readFloatLE(at+k*4));
    const cosine=Math.abs(rd.reduce((sum,v,k)=>sum+v*normal[k],0)/Math.hypot(...normal));
    const depthDifference=Math.abs(mesh-scalar),normalDisplacement=depthDifference*cosine;
    assert.ok(Number.isFinite(normalDisplacement));
    if(depthDifference>.05)aboveDepth++;if(normalDisplacement>.05)aboveNormal++;
    maxNormal=Math.max(maxNormal,normalDisplacement);
    rows.push({x,y,scalar,mesh,depthDifference,cosine,normalDisplacement,rd});
  }
  rows.sort((a,b)=>b.depthDifference-a.depthDifference);
  const worst=rows.slice(0,16).map(({rd,...row})=>{
    const sample=t=>surface.samplePosition(frame.cameraPosition.map((v,k)=>v+rd[k]*t),frame);
    return {...row,scalarF64:sample(row.scalar),meshF64:sample(row.mesh)};
  });
  return {sourceArchives,changed:rows.length,
    aboveDepth5cm:aboveDepth,aboveNormal5cm:aboveNormal,maxNormalDisplacement:maxNormal,worst,
    ordinaryAccepted:false,
    scope:'Archived depth/normal attribution and F64 CPU field at reconstructed rays; NOT GPU field residuals, mesh correctness, continuous error or first-root acceptance'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const report=analyzeFrustumDepthResidual();assert.ok(process.argv[2]);
  writeFileSync(resolve(process.argv[2]),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({changed:report.changed,aboveDepth5cm:report.aboveDepth5cm,
    aboveNormal5cm:report.aboveNormal5cm,maxNormalDisplacement:report.maxNormalDisplacement,worst:report.worst.slice(0,2)},null,2));
}
