import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadGlobalRelief} from '../engine/terrain/planet-relief-stream.mjs';
import {createPointHeightField} from '../engine/terrain/point-height-field.mjs';
import {createPointRelief} from '../engine/terrain/point-relief.mjs';
import {createPlanetSurfaceCellMesh} from '../engine/terrain/planet-surface-mesh.mjs';
import {PLANET_MESH_SEED_WGSL} from '../shaders/webgpu/planet-mesh-seed.mjs';

const ROOT=resolve(import.meta.dirname,'..'),RADIUS=6371000,RAD=Math.PI/180;
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function loadPlanetMeshFixtureField({assetRoot=ROOT}={}){
  if(typeof assetRoot!=='string'||!assetRoot.trim())throw TypeError('Mesh fixture asset root');
  const assets=resolve(assetRoot);
  const parent=await loadGlobalRelief({radius:RADIUS,detail:{lat:27.9881,lon:86.925},fetch:async url=>{
    if(!url.startsWith('/assets/world/terrain/global/'))throw Error('Unexpected mesh fixture terrain input');
    return new Response(await readFile(resolve(assets,'.'+url)));
  }});
  const base=join(assets,'assets/world/terrain/copernicus-dem-30m/regions/16/4270/992');
  const metadata=JSON.parse(await readFile(base+'.json','utf8')),bytes=await readFile(base+'.bin');
  if(bytes.length!==metadata.bytes||hash(bytes)!==metadata.sha256)throw Error('Mesh fixture actual point integrity');
  const pointField=createPointHeightField(bytes,metadata);
  const relief=createPointRelief(parent.relief,pointField,{radius:RADIUS});
  const packet=relief.gpuPacket(RADIUS),packetSha256=hash(new Uint8Array(packet.buffer,packet.byteOffset,packet.byteLength));
  return {relief,pointField,pointMetadata:metadata,source:{radius:RADIUS,latitude:27.9881,longitude:86.925,
    pointSha256:metadata.sha256,packetSha256,packetVersion:packet[0],verticalCrs:3855,
    scope:'Authored cameras and authentic prepared ETOPO/fine/point field; not captured game rays or GPU frame acceptance'}};
}
export async function buildPlanetMeshSeedCases({relief,source}){
  const context={window:{}};vm.runInNewContext(await readFile(join(ROOT,'engine/world/terrain-cell.js'),'utf8'),context);
  const lat=source.latitude*RAD,lon=source.longitude*RAD;
  const up={x:Math.cos(lat)*Math.sin(lon),y:Math.sin(lat),z:Math.cos(lat)*Math.cos(lon)};
  const right={x:Math.cos(lon),y:0,z:-Math.sin(lon)};
  const north={x:-Math.sin(lat)*Math.sin(lon),y:Math.cos(lat),z:-Math.sin(lat)*Math.cos(lon)};
  const ground=relief.sampleHeight(source.latitude,source.longitude),cases=[],meshes=[];
  for(const spec of [{name:'near',level:20,cells:64,clearance:2,maxRadialError:.02},
    {name:'far',level:12,cells:128,clearance:1000,maxRadialError:.5}]){
    const cell=context.window.EngineTerrainCell.at(source.latitude,source.longitude,
      {radius:RADIUS,cellMeters:2*RADIUS/2**spec.level});
    const start=performance.now(),mesh=createPlanetSurfaceCellMesh({cell,cells:spec.cells,radius:RADIUS,
      relief,generation:source.packetSha256}),generationMs=performance.now()-start;
    const positions=new Uint8Array(mesh.positions.buffer),indices=new Uint8Array(mesh.indices.buffer);
    meshes.push(mesh);
    const radial=RADIUS+ground+spec.clearance;
    cases.push({...spec,cell:mesh.cell,anchor:mesh.anchor,generation:mesh.generation,generationMs,
      maxPackingErrorMeters:mesh.maxPackingErrorMeters,triangles:mesh.indices.length/3,
      vertices:mesh.positions.length/3,
      positions:{file:spec.name+'-positions.bin',bytes:positions.byteLength,sha256:hash(positions)},
      indices:{file:spec.name+'-indices.bin',bytes:indices.byteLength,sha256:hash(indices)},
      camera:{position:{x:up.x*radial,y:up.y*radial,z:up.z*radial},right,up:north,
        forward:{x:-up.x,y:-up.y,z:-up.z},fov:55}});
  }
  const fixture={schema:1,source,width:512,height:384,shaderSha256:hash(PLANET_MESH_SEED_WGSL),cases,
    gates:{minimumSampledHits:32,minimumTotalHits:1024,normalUnitTolerance:.002,
      p95RasterMs:2,batches:32,drawsPerBatch:16,warmupBatches:4},
    limits:'Geometry-seed component only. Unknown pixels need canonical fallback; no material/normal authority, full planet LOD, game FPS or main integration.'};
  return {fixture,meshes,relief};
}
export async function stagePlanetMeshSeed(destination){
  if(typeof destination!=='string'||!destination.trim())throw TypeError('Mesh fixture destination');
  const {fixture,meshes}=await buildPlanetMeshSeedCases(await loadPlanetMeshFixtureField());
  await mkdir(destination,{recursive:true});
  for(let i=0;i<meshes.length;i++){
    await writeFile(join(destination,fixture.cases[i].positions.file),new Uint8Array(meshes[i].positions.buffer));
    await writeFile(join(destination,fixture.cases[i].indices.file),new Uint8Array(meshes[i].indices.buffer));
  }
  await writeFile(join(destination,'planet-mesh-fixture.json'),JSON.stringify(fixture,null,2));
  for(const [from,to]of [['rhi/planet-mesh-seed-pass.mjs','planet-mesh-seed-pass.mjs'],
    ['shaders/webgpu/planet-mesh-seed.mjs','planet-mesh-seed.mjs'],['tests/planet-mesh-seed-gpu.html','planet-mesh-seed-gpu.html']]){
    let text=await readFile(join(ROOT,from),'utf8');
    if(to==='planet-mesh-seed-pass.mjs')text=text.replace('../shaders/webgpu/planet-mesh-seed.mjs','./planet-mesh-seed.mjs');
    await writeFile(join(destination,to),text);
  }
  return fixture;
}
const finitePositive=value=>typeof value==='number'&&Number.isFinite(value)&&value>0;
const same=(a,b)=>{
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return Object.is(a,b);
  const ak=Object.keys(a).sort(),bk=Object.keys(b).sort();
  return ak.length===bk.length&&ak.every((key,i)=>key===bk[i]&&same(a[key],b[key]));
};
const withoutBuildTime=({generationMs,...spec})=>spec;
function rayAt(camera,x,y,w,h){
  const scale=Math.tan(camera.fov*RAD/2),u=(x+.5-w*.5)/h*scale,v=-(y+.5-h*.5)/h*scale;
  const d=[camera.forward.x+u*camera.right.x+v*camera.up.x,
    camera.forward.y+u*camera.right.y+v*camera.up.y,camera.forward.z+u*camera.right.z+v*camera.up.z];
  const length=Math.hypot(...d);return d.map(value=>value/length);
}
function radialResidual(p,relief,radius){
  const r=Math.hypot(...p),lat=Math.asin(Math.max(-1,Math.min(1,p[1]/r)))/RAD,lon=Math.atan2(p[0],p[2])/RAD;
  const height=relief.sampleHeight(lat,lon);
  if(!Number.isFinite(height)||!finitePositive(r))throw Error('Nonfinite radial witness');
  return Math.abs(r-radius-height);
}
// Independent f64 Moller-Trumbore scan of every packed triangle, with no cell/DDA lookup.
function triangleDepth(mesh,camera,d,{allowMiss=false}={}){
  const p=mesh.positions,ix=mesh.indices;
  const ox=camera.position.x-mesh.anchor.x,oy=camera.position.y-mesh.anchor.y,oz=camera.position.z-mesh.anchor.z;
  let nearest=Infinity,winner=-1;
  for(let i=0;i<ix.length;i+=3){
    const a=ix[i]*3,b=ix[i+1]*3,c=ix[i+2]*3;
    const ex=p[b]-p[a],ey=p[b+1]-p[a+1],ez=p[b+2]-p[a+2];
    const fx=p[c]-p[a],fy=p[c+1]-p[a+1],fz=p[c+2]-p[a+2];
    const px=d[1]*fz-d[2]*fy,py=d[2]*fx-d[0]*fz,pz=d[0]*fy-d[1]*fx;
    const det=ex*px+ey*py+ez*pz;if(det===0)continue;
    const tx=ox-p[a],ty=oy-p[a+1],tz=oz-p[a+2];
    const u=(tx*px+ty*py+tz*pz)/det;if(u< -1e-10||u>1+1e-10)continue;
    const qx=ty*ez-tz*ey,qy=tz*ex-tx*ez,qz=tx*ey-ty*ex;
    const v=(d[0]*qx+d[1]*qy+d[2]*qz)/det;if(v< -1e-10||u+v>1+1e-10)continue;
    const t=(fx*qx+fy*qy+fz*qz)/det;
    if(t>0&&t<nearest){nearest=t;winner=i/3;}
  }
  if(!Number.isFinite(nearest)){
    if(allowMiss)return null;
    throw Error('GPU sampled hit has no packed-triangle oracle hit');
  }
  return {distance:nearest,triangle:winner};
}
export { rayAt as planetMeshSeedRayAt, triangleDepth as planetMeshPackedTriangleDepth };
export function analyzePlanetMeshSeedReport(report,{fixture,meshes,relief}){
  const {source,width:w,height:h}=fixture;
  if(report?.schema!==1||report.status!=='GPU_COMPLETE'||!Array.isArray(report.errors)||report.errors.length
    ||!same(report.source,source)||report.width!==w||report.height!==h||w!==512||h!==384
    ||report.shaderSha256!==fixture.shaderSha256||!Array.isArray(report.cases)||report.cases.length!==2
    ||!finitePositive(report.pipelineCreationMs))throw Error('Mesh GPU provenance/completion/errors');
  if(!same(report.controls,{omittedDrawRejected:true,omittedEncoderRejected:true,
    omittedDrawHits:0,omittedEncoderNonfinite:w*h}))throw Error('Mesh GPU negative controls');
  const results=[];
  for(let caseIndex=0;caseIndex<2;caseIndex++){
    const row=report.cases[caseIndex],spec=fixture.cases[caseIndex],mesh=meshes[caseIndex],{camera}=spec;
    if(!row||!same(withoutBuildTime(row.spec??{}),withoutBuildTime(spec))||!finitePositive(row.spec.generationMs)
      ||!Number.isInteger(row.totalHits)||row.totalHits<1024||row.totalHits>w*h||row.nonfinite!==0
      ||!Array.isArray(row.timingsMs)||row.timingsMs.length!==32||!row.timingsMs.every(finitePositive)
      ||!Array.isArray(row.encodeHostMs)||row.encodeHostMs.length!==32||!row.encodeHostMs.every(v=>Number.isFinite(v)&&v>=0)
      ||!Number.isFinite(row.uploadHostMs)||row.uploadHostMs<0||!/^[0-9a-f]{64}$/.test(row.fullReadbackSha256)
      ||!Array.isArray(row.samples)||row.samples.length!==768)throw Error('Incomplete mesh case/provenance');
    let count=0,maxResidual=0,maxUnitError=0,minFacing=1;const witnesses=[],seen=new Set();
    for(const sample of row.samples){
      if(!Array.isArray(sample)||sample.length!==6||!sample.every(v=>typeof v==='number'&&Number.isFinite(v)))throw Error('Mesh sample shape/finite');
      const [x,y,nx,ny,nz,t]=sample,key=y*w+x;
      if(!Number.isInteger(x)||!Number.isInteger(y)||x<8||x>=w||y<8||y>=h||(x-8)%16||(y-8)%16||seen.has(key))throw Error('Mesh sample grid/duplicate');
      seen.add(key);
      if(t===-1){if(nx!==0||ny!==0||nz!==0)throw Error('Invalid cleared pixel');continue;}
      if(!finitePositive(t))throw Error('Invalid sampled distance');
      const d=rayAt(camera,x,y,w,h),p=[camera.position.x+d[0]*t,camera.position.y+d[1]*t,camera.position.z+d[2]*t];
      const residual=radialResidual(p,relief,source.radius);maxResidual=Math.max(maxResidual,residual);
      maxUnitError=Math.max(maxUnitError,Math.abs(Math.hypot(nx,ny,nz)-1));
      minFacing=Math.min(minFacing,(nx*p[0]+ny*p[1]+nz*p[2])/Math.hypot(...p));count++;
      witnesses.push({x,y,distance:t,radialResidualMeters:residual,d});
    }
    if(count>row.totalHits||row.totalHits>w*h-(768-count))throw Error('Inconsistent hit counters');
    const oracle=witnesses.sort((a,b)=>b.radialResidualMeters-a.radialResidualMeters).slice(0,5).map(({d,...sample})=>{
      const hit=triangleDepth(mesh,camera,d),p=[camera.position.x+d[0]*hit.distance,camera.position.y+d[1]*hit.distance,camera.position.z+d[2]*hit.distance];
      return {...sample,triangle:hit.triangle,triangleDistance:hit.distance,
        depthDifferenceMeters:Math.abs(hit.distance-sample.distance),triangleRadialResidualMeters:radialResidual(p,relief,source.radius)};
    });
    const timings=[...row.timingsMs].sort((a,b)=>a-b),p95=timings[Math.ceil(timings.length*.95)-1];
    const limit=row.spec.name==='near'?.02:.5;
    const pass=count>=32&&maxResidual<=limit&&maxUnitError<=.002&&minFacing>0&&p95<=2;
    results.push({name:spec.name,pass,sampledHits:count,totalHits:row.totalHits,maxRadialErrorMeters:maxResidual,
      radialLimitMeters:limit,maxUnitError,minFacing,rasterMedianMs:timings[16],rasterP95Ms:p95,
      generation:spec.generation,cell:spec.cell,camera:spec.camera,positions:spec.positions,indices:spec.indices,
      generationMs:row.spec.generationMs,packingErrorMeters:spec.maxPackingErrorMeters,
      maxDepthDifference:Math.max(0,...oracle.map(row=>row.depthDifferenceMeters)),oracle});
  }
  return {status:results.every(row=>row.pass)?'PASS':'REJECT',results,source,
    scope:'Sampled radial geometry residual and standalone raster cost; f64 packed-triangle depth diagnosis does not waive radial gates. NOT root/material/HDR equivalence or game FPS. Readback hash is shape-checked, not independently recoverable from sparse samples.'};
}
export async function analyzePlanetMeshSeed(report){
  return analyzePlanetMeshSeedReport(report,await buildPlanetMeshSeedCases(await loadPlanetMeshFixtureField()));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [command,path]=process.argv.slice(2);
  if(command==='stage')console.log(JSON.stringify(await stagePlanetMeshSeed(resolve(path)),null,2));
  else if(command==='analyze'){
    const result=await analyzePlanetMeshSeed(JSON.parse(await readFile(resolve(path),'utf8')));
    console.log(JSON.stringify(result,null,2));if(result.status!=='PASS')process.exitCode=1;
  }else throw Error('Usage: planet-mesh-seed-fixture.mjs stage <served-dir> | analyze <GPU-report>');
}
