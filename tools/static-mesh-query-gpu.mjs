import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {createStaticMeshQueryPacket} from '../engine/render/static-mesh-query-packet.mjs';
import {createRebasedStaticMeshQuery} from '../engine/render/rebased-static-mesh-query.mjs';
import {createStaticMeshQueryPass} from '../rhi/static-mesh-query-pass.mjs';
import {createStaticMeshQueryWGSL} from '../shaders/webgpu/static-mesh-query.mjs';
import {createForestScene} from '../engine/game/forest-scene.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {getTriangleIntersectionWGSL} from '../shaders/webgpu/shared-triangle.mjs';
import {RAY_ALIGNED_TRIANGLE_CANDIDATE} from './helpers/ray-aligned-triangle-candidate.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const normalize=v=>{const length=Math.hypot(...v);return v.map(x=>x/length);};
function quad(z,x,materialIndex){return {positions:new Float32Array([-2+x,-2,z,2+x,-2,z,2+x,2,z,-2+x,2,z]),
 normals:new Float32Array([0,0,-1,.2,0,-1,0,.2,-1,-.2,0,-1]),uvs:new Float32Array([0,0,1,0,1,1,0,1]),indices:new Uint32Array([0,2,1,0,3,2]),materialIndex};}

// Independent scalar brute-force oracle: no BVH boxes/escape links or shader
// output used to select the expected closest triangle. Same documented1mm cut.
export function bruteStaticMesh(packet,ray){
 const [ox,oy,oz,minimum,dx,dy,dz,maximum]=ray;
 if(![ox,oy,oz,minimum,dx,dy,dz,maximum].every(Number.isFinite)||Math.max(Math.abs(ox),Math.abs(oy),Math.abs(oz))>=1e8
  ||Math.max(Math.abs(dx),Math.abs(dy),Math.abs(dz))>1.001||Math.abs(dx*dx+dy*dy+dz*dz-1)>.002||minimum<.001||maximum<=minimum||maximum>1e9)return null;
 let best=maximum,triangle=-1,bary=[0,0];const data=packet.data;
 for(let i=0;i<packet.triCount;i++){
  const p=packet.triangleOffset+i*16,x0=data[p],y0=data[p+1],z0=data[p+2];
  const ax=data[p+3]-x0,ay=data[p+4]-y0,az=data[p+5]-z0,bx=data[p+6]-x0,by=data[p+7]-y0,bz=data[p+8]-z0;
  const px=dy*bz-dz*by,py=dz*bx-dx*bz,pz=dx*by-dy*bx,det=ax*px+ay*py+az*pz;
  if(Math.abs(det)<1e-7)continue;const tx=ox-x0,ty=oy-y0,tz=oz-z0,inv=1/det,u=(tx*px+ty*py+tz*pz)*inv;
  if(u<0||u>1)continue;const qx=ty*az-tz*ay,qy=tz*ax-tx*az,qz=tx*ay-ty*ax,v=(dx*qx+dy*qy+dz*qz)*inv;
  if(v<0||u+v>1)continue;const t=(bx*qx+by*qy+bz*qz)*inv;
  if(t>minimum&&t>.001&&(t<best||t===best&&triangle>=0&&i<triangle)){best=t;triangle=i;bary=[u,v];}
 }
 return {t:triangle<0?-1:best,triangle,bary};
}

export async function run([dawn,output,variant,predicate='canonical',preparedDirectory]){
 assert.ok(['canonical','ray-aligned'].includes(predicate),'Unknown triangle predicate');
 assert.ok(variant===undefined||['rebased','geographic','edges','composed','overview','adaptive'].includes(variant),'Unknown static mesh query variant');
 assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
 const pins={},save=async(name,data)=>{const bytes=Buffer.isBuffer(data)?data:Buffer.from(typeof data==='string'?data:JSON.stringify(data,null,2));
  await writeFile(join(output,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};};
 for(const file of ['engine/render/static-mesh-query-packet.mjs','engine/character/shadow-bvh.mjs','rhi/static-mesh-query-pass.mjs','rhi/gpu-buffer-retirement.mjs',
  'shaders/webgpu/static-mesh-query.mjs','shaders/webgpu/ray-character.js','tools/static-mesh-query-gpu.mjs',
  'engine/game/forest-scene.mjs','engine/game/forest-ground.mjs','engine/world.js','engine/scene.js','engine/terrain/runtime-patch.js'])
  await save('source-'+file.replaceAll('/','__'),await readFile(new URL('../'+file,import.meta.url)));
 const h=await loadRayTransport('glass'),triangleSource=predicate==='canonical'?getTriangleIntersectionWGSL(h.ray.createRayCharacterWGSL()):RAY_ALIGNED_TRIANGLE_CANDIDATE;
 await save('source-tools__helpers__ray-aligned-triangle-candidate.mjs',await readFile(new URL('./helpers/ray-aligned-triangle-candidate.mjs',import.meta.url)));
 await save('executed.wgsl',createStaticMeshQueryWGSL(triangleSource));
 const scope={window:{}};for(const f of ['engine/world.js','engine/scene.js','engine/terrain/runtime-patch.js'])vm.runInNewContext(await readFile(new URL('../'+f,import.meta.url),'utf8'),scope);
 const forest=variant?null:createForestScene({apis:scope.window,bodyCenter:{x:0,y:0,z:0},bodyRadius:6371000,normalize3:scope.window.EngineWorld.normalize3,sceneSeed:42}).forest;
 const mesh=(m,materialIndex)=>({positions:Float32Array.from(m.positions),normals:Float32Array.from(m.normals),uvs:Float32Array.from(m.uvs),indices:Uint32Array.from(m.indices),materialIndex});
 const simple=createStaticMeshQueryPacket([quad(4,0,7),quad(6,0,11),quad(4,8,23)]);
 const start=performance.now(),large=forest?createStaticMeshQueryPacket([mesh(forest.ground.groundMesh,0),mesh(forest.mesh,1)]):null,forestBuildMs=forest?performance.now()-start:0;
 const simpleRays=[];for(let y=0;y<12;y++)for(let x=0;x<12;x++)simpleRays.push([0,0,0,.001,...normalize([(x-5.5)*.14,(y-5.5)*.14,1]),30]);
 simpleRays.push([0,0,0,.001,0,0,1,4],[0,0,0,.001,1,0,0,30],[0,0,0,.001,...normalize([8,0,4]),30],
  [0,0,0,.001,0,0,0,30],[0,0,0,.001,0,0,1,-1],
  [NaN,0,0,.001,0,0,1,30],[0,0,0,0,0,0,1,30],[0,0,0,.001,0,0,1,Infinity],[1e9,0,0,.001,0,0,1,30]);
 const forestRays=[];for(let i=0;i<64;i++){const angle=(i+.13)*Math.PI*2/64;forestRays.push([0,2,0,.001,...normalize([Math.cos(angle),i%4===0?-.3:.01,Math.sin(angle)]),500]);}
 const cohorts=variant?[]:[{name:'simple',packet:simple,rays:simpleRays},{name:'forest',packet:large,rays:forestRays}];
 if(variant==='overview'){
  const {buildPlanetOverviewQueryFixture}=await import('./helpers/planet-overview-query-fixture.mjs');
  const fixture=await buildPlanetOverviewQueryFixture();
  for(const file of ['engine/world/planet-overview-mesh.mjs','tools/helpers/planet-overview-query-fixture.mjs'])
   await save('source-'+file.replaceAll('/','__'),await readFile(new URL('../'+file,import.meta.url)));
  await save('overview-metadata.json',fixture.metadata);
  for(const key of ['positions','normals','uvs','indices'])await save('overview-prepared-'+key+'.bin',Buffer.from(fixture.mesh[key].buffer));
  cohorts.push({name:'overview',packet:fixture.packet,rays:fixture.rays,authored:fixture.authored});
 }
 if(variant==='composed'){
  assert.ok(isAbsolute(preparedDirectory),'Explicit prepared composition directory required');
  const metadata=JSON.parse(await readFile(join(preparedDirectory,'report.json'),'utf8'));
  assert.equal(metadata.sourceVersion,4);assert.equal(metadata.vertices,4225);assert.equal(metadata.triangles,8192);
  const prepared={materialIndex:0};
  for(const[key,Type]of [['positions',Float32Array],['normals',Float32Array],['uvs',Float32Array],['indices',Uint32Array]]){
   const bytes=await readFile(join(preparedDirectory,key+'.bin'));
   assert.equal(bytes.length,(key==='indices'?8192*3:key==='uvs'?4225*2:4225*3)*4,'Prepared input budget');
   prepared[key]=new Type(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
   await save('composed-prepared-'+key+'.bin',bytes);
  }
  const packet=createStaticMeshQueryPacket([prepared]);
  assert.deepEqual(Buffer.from(packet.data.buffer),await readFile(join(preparedDirectory,'geometry.bin')));
  assert.deepEqual(Buffer.from(packet.normals.buffer),await readFile(join(preparedDirectory,'normals-packet.bin')));
  const rays=[],authored=[],up=metadata.frame.axes[1];
  for(let i=0;i<64;i++){
   const tri=(i*127+17)%8192,offset=packet.triangleOffset+tri*16;
   const p=[0,1,2].map(k=>(packet.data[offset+k]+packet.data[offset+3+k]+packet.data[offset+6+k])/3);
   rays.push([...p.map((v,k)=>v+20*up[k]),.001,...up.map(v=>-v),40]);authored.push(20);
  }
  const outside=[0,1,2].map(k=>metadata.frame.axes[0][k]*512+up[k]*100);
  rays.push([...outside,.001,...up.map(v=>-v),1000]);authored.push(-1);
  rays.push([...rays[0].slice(0,7),10]);authored.push(-1);
  rays.push([0,0,0,.001,0,0,0,40]);authored.push(null);
  await save('composed-metadata.json',metadata);
  cohorts.push({name:'composed',packet,rays,authored});
 }
 if(variant==='edges'){
  for(let axis=0;axis<3;axis++){
   const rotate=v=>[v[(0+axis)%3],v[(1+axis)%3],v[(2+axis)%3]];
   const geometry=quad(4,0,7);
   for(const field of ['positions','normals'])geometry[field]=Array.from(geometry[field]).flatMap((_,i,a)=>i%3?[]:rotate(a.slice(i,i+3)));
   const points=[[-2,-2],[2,-2],[2,2],[-2,2],[0,0],[-1,-1],[1,1],[0,-2],[2,0],[0,2],[-2,0]];
   const rays=[],authored=[];
   const add=(o,d,max,want)=>{rays.push([...rotate(o),.001,...rotate(d),max]);authored.push(want);};
   for(const [x,y]of points)for(const sign of [-1,1])add([x,y,4-sign*4],[0,0,sign],8,4);
   for(const [x,y]of [[-2.0001,0],[2.0001,0],[0,-2.0001],[0,2.0001]])
    for(const sign of [-1,1])add([x,y,4-sign*4],[0,0,sign],8,-1);
   add([0,0,0],[0,0,1],3.99,-1);
   add([0,0,0],[1,0,0],8,-1);
   const grazing=normalize([1,0,.0001]);
   add(grazing.map((v,k)=>[0,0,4][k]-v*4),grazing,8,4);
   cohorts.push({name:'edges-axis'+axis,packet:createStaticMeshQueryPacket([mesh(geometry,7)]),rays,authored});
  }
  const degenerate={positions:new Float32Array([0,0,4,1,0,4,2,0,4]),normals:new Float32Array([0,0,-1,0,0,-1,0,0,-1]),uvs:new Float32Array(6),indices:new Uint32Array([0,1,2]),materialIndex:0};
  cohorts.push({name:'degenerate',packet:createStaticMeshQueryPacket([degenerate]),rays:[[1,0,0,.001,0,0,1,8],[0,0,0,.001,0,0,1,8]],authored:[-1,-1]});
 }
 if(variant==='rebased'){
  await save('source-engine__render__rebased-static-mesh-query.mjs',await readFile(new URL('../engine/render/rebased-static-mesh-query.mjs',import.meta.url)));
  const source=quad(4,0,23);source.positions=Float64Array.from(source.positions);
  for(let i=2;i<source.positions.length;i+=3)source.positions[i]=4.0125;
  const config={meshes:[source],anchor:[1e12,-1e12,1e12],queryOrigin:[1e12,-1e12,1e12],
   axes:[[0,0,-1],[0,1,0],[1,0,0]]};
  const rebased=createRebasedStaticMeshQuery(config);
  const prepared=rebased.meshes[0];
  for(const key of ['positions','normals','uvs','indices'])await save('rebased-prepared-'+key+'.bin',
   Buffer.from(prepared[key].buffer,prepared[key].byteOffset,prepared[key].byteLength));
  await save('rebased-source.json',{anchor:config.anchor,queryOrigin:config.queryOrigin,axes:config.axes,
   localPositions:Array.from(source.positions),frame:rebased.frame,roundingMeters:rebased.maxObservedComponentRoundingMeters,
   scope:'Triangle adapter only, not equality to canonical composed relief or runtime promotion'});
  cohorts.push({name:'rebased',packet:rebased.packet,rays:[
   [.3,.2,0,.001,1,0,0,20],[0,.3,.2,.001,1,0,0,20],
   [0,8,0,.001,1,0,0,20],[0,0,0,.001,-1,0,0,20],
   [0,0,0,.001,1,0,0,4.01],[0,0,0,.001,0,0,0,20]]});
 }
 if(variant==='geographic'){
  for(const file of ['tools/helpers/geographic-mesh-query-fixture.mjs','engine/terrain/height-grid.js',
   'engine/terrain/global-relief.mjs','engine/terrain/global-relief-contract.mjs','engine/render/rebased-static-mesh-query.mjs'])
   await save('source-'+file.replaceAll('/','__'),await readFile(new URL('../'+file,import.meta.url)));
  const source=await readFile(new URL('../assets/world/terrain/global/relief-10min.airdem',import.meta.url));
  assert.equal(sha(source),'28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b','Pinned real relief asset');
  const {buildGeographicMeshQueryFixture}=await import('./helpers/geographic-mesh-query-fixture.mjs');
  const fixture=await buildGeographicMeshQueryFixture(source);
  await save('geographic-metadata.json',fixture.metadata);
  await save('geographic-authored-distances.json',fixture.authoredDistances);
  const prepared=fixture.renderMeshes[0];
  for(const key of ['positions','normals','uvs','indices'])await save('geographic-prepared-'+key+'.bin',
   Buffer.from(prepared[key].buffer,prepared[key].byteOffset,prepared[key].byteLength));
  cohorts.push({name:'geographic',packet:fixture.packet,rays:fixture.rays,authored:fixture.authoredDistances});
 }
 if(variant==='adaptive'){
  for(const file of ['tools/helpers/adaptive-relief-query-fixture.mjs','engine/world/packed-relief-surface.mjs',
   'engine/world/packed-relief-tile-sampler.mjs','engine/world/packed-relief-tile-adaptive.mjs','engine/render/rebased-static-mesh-query.mjs'])
   await save('source-'+file.replaceAll('/','__'),await readFile(new URL('../'+file,import.meta.url)));
  const {buildAdaptiveReliefQueryFixture}=await import('./helpers/adaptive-relief-query-fixture.mjs');
  const fixture=buildAdaptiveReliefQueryFixture();await save('adaptive-metadata.json',fixture.metadata);
  await save('adaptive-authored-distances.json',fixture.authoredDistances);
  for(const key of ['positions','normals','uvs','indices']){
   const a=fixture.renderMeshes[0][key];await save('adaptive-prepared-'+key+'.bin',Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
  cohorts.push({name:'adaptive',packet:fixture.packet,rays:fixture.rays,authored:fixture.authoredDistances});
 }
 for(const c of cohorts){
  c.input=Float32Array.from(c.rays.flat());c.reference=c.rays.map((_,i)=>bruteStaticMesh(c.packet,c.input.subarray(i*8,i*8+8)));
  if(c.name==='rebased')for(const[i,expected]of [[0,3.7125],[1,4.0125]]){
   assert.ok(c.reference[i].triangle>=0&&Math.abs(c.reference[i].t-expected)<1e-5,'Authored centimetre plane survives trillion-metre anchor');
  }
  if(['geographic','composed','overview','adaptive'].includes(c.name))for(let i=0;i<c.reference.length;i++){
   const expected=c.authored[i],actual=c.reference[i];
   if(expected===null)assert.equal(actual,null);
   else if(expected<0)assert.equal(actual.triangle,-1);
   else assert.ok(actual.triangle>=0&&Math.abs(actual.t-expected)<.001,'Independent geographic triangle height oracle');
  }
  if(variant==='edges')for(let i=0;i<c.reference.length;i++){
   assert.equal(c.reference[i].triangle>=0,c.authored[i]>0,'Authored edge/outside/degenerate classification');
   if(c.authored[i]>0)assert.ok(Math.abs(c.reference[i].t-c.authored[i])<.002,'Authored metric distance');
  }
  await save(c.name+'-geometry.bin',Buffer.from(c.packet.data.buffer));await save(c.name+'-normals.bin',Buffer.from(c.packet.normals.buffer));
  await save(c.name+'-rays.bin',Buffer.from(c.input.buffer));await save(c.name+'-fixture.json',{nodeCount:c.packet.nodeCount,triangleOffset:c.packet.triangleOffset,triCount:c.packet.triCount,bounds:c.packet.bounds,reference:c.reference});
 }
 const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
 const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],owners=[],errors=[],records=[];let closing=false,scoped=false,pending,failure;
  const own=x=>(owned.push(x),x),listener=e=>errors.push(String(e.error.message));device.addEventListener('uncapturederror',listener);
  const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
  const timer=setTimeout(()=>{errors.push('Static mesh query GPU deadline');closing=true;device.destroy();},60000);
  const read=async b=>{await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange().slice(0));}finally{b.unmap();}};
  try{
   device.pushErrorScope('validation');scoped=true;
   for(const c of cohorts){
    const begin=performance.now(),owner=await createStaticMeshQueryPass(device,{packet:c.packet,triangleSource,maxRays:256,maxNodeVisits:8192});owners.push(owner);
    const compileAndUploadMs=performance.now()-begin,count=c.rays.length;
    const buffer=(size,usage)=>own(device.createBuffer({size,usage})),rays=buffer(c.input.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),results=buffer((count+3)*64,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
    const readback=buffer(results.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);device.queue.writeBuffer(rays,0,c.input);
    for(const mode of ['nearest','any','budget']){
     device.queue.writeBuffer(results,0,new Uint32Array((count+3)*16).fill(0xdeadbeef));owner.beginFrame();const encoder=device.createCommandEncoder();pending={owner,encoder};
     owner.encode(encoder,{rays,results,count,anyHit:mode==='any',nodeBudget:mode==='budget'?1:8192});encoder.copyBufferToBuffer(results,0,readback,0,results.size);device.queue.submit([encoder.finish()]);owner.afterSubmit(encoder);pending=null;
     const bytes=await read(readback);await save(c.name+'-'+mode+'.bin',bytes);let hits=0,misses=0,invalid=0,exhausted=0,maxNodes=0,maxTriangles=0,maxDistanceError=0,offscreen=0;
     for(let i=0;i<count;i++){
      const p=i*64,status=bytes.readFloatLE(p+44),t=bytes.readFloatLE(p),tri=bytes.readFloatLE(p+12),reference=c.reference[i];
      assert.equal(bytes.readUInt32LE(p+60),1,'Every ray writes witness');maxNodes=Math.max(maxNodes,bytes.readUInt32LE(p+48));maxTriangles=Math.max(maxTriangles,bytes.readUInt32LE(p+52));
      if(reference===null){assert.equal(status,2);invalid++;continue;}
      if(mode==='budget'){assert.ok(status===0||status===3);if(status===3)exhausted++;else misses++;continue;}
      assert.notEqual(status,3,'Actual queries must finish within the admitted budget');assert.equal(status,reference.triangle>=0?1:0);
      if(status===0){assert.equal(t,-1);assert.equal(tri,-1);misses++;continue;}
      assert.ok(Number.isInteger(tri)&&tri>=0&&tri<c.packet.triCount);hits++;
      const ray=c.input.subarray(i*8,i*8+8);assert.ok(t>ray[3]&&t<ray[7]);
      if(mode==='nearest'){const error=Math.abs(t-reference.t);assert.ok(error<.001,'Closest metric distance matches brute force');maxDistanceError=Math.max(maxDistanceError,error);}
      const base=c.packet.triangleOffset+tri*16,u=bytes.readFloatLE(p+4),v=bytes.readFloatLE(p+8),w=1-u-v;
      assert.ok(u>=-1e-5&&v>=-1e-5&&w>=-1e-5);const normal=[0,1,2].map(k=>bytes.readFloatLE(p+16+k*4));assert.ok(Math.abs(Math.hypot(...normal)-1)<1e-5);
      assert.equal(bytes.readFloatLE(p+28),c.packet.data[base+15]);if(bytes.readFloatLE(p+28)===23)offscreen++;
      const authored=[0,1,2].map(k=>c.packet.normals[tri*12+k]*w+c.packet.normals[tri*12+3+k]*u+c.packet.normals[tri*12+6+k]*v);
      const a=[0,1,2].map(k=>c.packet.data[base+3+k]-c.packet.data[base+k]),b=[0,1,2].map(k=>c.packet.data[base+6+k]-c.packet.data[base+k]);
      const flat=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
      const expectedNormal=normalize(Math.hypot(...authored)>1e-6?authored:flat);
      for(let k=0;k<3;k++)assert.ok(Math.abs(normal[k]-expectedNormal[k])<.0001,'Authored interpolated normal');
      assert.equal(bytes.readFloatLE(p+40),flat.reduce((s,n,k)=>s+n*ray[k+4],0)<0?1:-1,'Geometric facing');
      for(let k=0;k<3;k++){
       const position=c.packet.data[base+k]*w+c.packet.data[base+3+k]*u+c.packet.data[base+6+k]*v;
       assert.ok(Math.abs(position-(ray[k]+ray[k+4]*t))<.001,'Reported barycentric hit lies on actual geometry');
      }
      for(let k=0;k<2;k++){const expected=c.packet.data[base+9+k]*w+c.packet.data[base+11+k]*u+c.packet.data[base+13+k]*v;assert.ok(Math.abs(expected-bytes.readFloatLE(p+32+k*4))<.0005);}
     }
     for(let i=count*64;i<bytes.length;i+=4)assert.equal(bytes.readUInt32LE(i),0xdeadbeef,'Tail canaries unchanged');
     if(c.name==='degenerate'){assert.equal(hits,0);assert.equal(misses,count);assert.equal(exhausted,0);}
     else if(mode!=='budget'){assert.ok(hits>0&&misses>0);if(c.name==='simple')assert.ok(offscreen>0,'Off-screen mesh must still intersect');}
     else assert.ok(exhausted>0,'Budget exhaustion must be explicit, never fabricated miss');
     records.push({cohort:c.name,mode,count,hits,misses,invalid,exhausted,maxNodes,maxTriangles,maxDistanceError,
      ...(variant?{material23Witnesses:offscreen}:{offscreen}),compileAndUploadMs});
    }
   }
   assert.equal(await device.popErrorScope(),null);scoped=false;
   return {executionPassed:true,adapter:adapter.info.description,predicate,forestBuildMs,records,ordinaryAccepted:false,performanceAccepted:false,
    ...(variant==='rebased'?{rebasedMeshPrototype:true}:{}),
    ...(variant==='geographic'?{geographicMeshPrototype:true}:{}),
    scope:variant==='adaptive'?'Actual adaptive packed-v4 local mesh query; not scalar-field GPU equivalence, full-world clear, raster, physics, native or FPS acceptance.':variant==='overview'?'Far-only whole-planet coarse triangle query, numeric units1000m and1m cutoff. Not local detail, composed-field equivalence, image, runtime/native integration or FPS.':variant==='composed'?'Actual CPU v4-composed terrain mesh queried on GPU. No GPU scalar-field equivalence, photo UV, planetary clear certificate, scene/physics/native integration or FPS acceptance.':variant==='edges'?'QA shared-edge/vertex, outside, two-sided, three dominant axes, grazing and degenerate controls. No universal watertightness, conservative slab proof, native,production or performance acceptance.':variant==='geographic'?'Actual standalone geographic triangle tile using pinned base DEM, independent mesh-height/brute-force checks and common prepared coordinates. No photo UV, full-v4 field equivalence, planetary clear certificate, raster/physics integration or FPS acceptance.':
    variant==='rebased'?'Actual standalone rebased triangle fixture only, independent authored-distance/brute-force checks, materials/UV/normals and exhausted/invalid status. No forest dispatch, canonical scalar-relief equivalence, runtime integration, native or FPS acceptance.':
    'Actual standalone closest/any-hit BVH query over indexed fixtures AND full authored forest, independent brute-force metric oracle, materials/UV/normals and explicit exhausted/invalid status. Not integrated Direct/Specular/GI, native host, game image or FPS.'};
  }catch(error){failure=error;throw error;}
  finally{
   if(pending)pending.owner.discard(pending.encoder);await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
   if(scoped){const error=await device.popErrorScope();if(error)errors.push(error.message);}for(const owner of owners)await owner.dispose().catch(e=>errors.push(String(e)));
   for(const resource of owned.reverse())resource.destroy();closing=true;device.destroy();await lost;clearTimeout(timer);device.removeEventListener('uncapturederror',listener);
   await save('errors.json',errors);if(!failure)assert.deepEqual(errors,[]);
  }
 });
 await save('report.json',report);await writeFile(join(output,'index.json'),JSON.stringify({pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
 run(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});
