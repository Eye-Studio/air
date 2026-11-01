import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {isDeepStrictEqual} from 'node:util';
import {hash,loadPlanetMeshFixtureField,analyzePlanetMeshSeedReport} from './planet-mesh-seed-fixture.mjs';
import {buildSourceAlignedMeshCases} from './source-aligned-mesh-fixture.mjs';
import {createPointRootQualifier} from '../engine/terrain/point-root-qualification.mjs';
import {pointFieldFrameCoordinate} from '../engine/terrain/point-height-field.mjs';
const ROOT=resolve(import.meta.dirname,'..'),RAD=Math.PI/180;
export async function createPointRootQualificationShader({origins=false}={}){
  const context={window:{}};
  for(const file of ['global-relief.js','ray-intersections.js'])vm.runInNewContext(await readFile(join(ROOT,'shaders/webgpu',file),'utf8'),context);
  const chunks=context.window.EngineShaderChunks.webgpuRay,intersections=chunks.createRayIntersectionsWGSL();
  const start=intersections.indexOf('fn intersectGravityBodyShellRange('),end=intersections.indexOf('// Multipatch atlas');
  if(start<0||end<=start)throw Error('Canonical shell seam changed');
  return `@group(0) @binding(2) var<uniform> settings:vec4f;
fn uGravityBodyRadius()->f32{return 6371000.;}fn uCameraHeight()->f32{return settings.w;}
fn uCamPos()->vec3f{return vec3f(0.);}fn uBodyCenter()->vec3f{return settings.xyz;}
${intersections.slice(start,end)}
${chunks.createGlobalReliefWGSL()}
struct Query{${origins?'origin:vec4f,':''}direction:vec4f,interval:vec4f}
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
if(id.x>=arrayLength(&queries)){return;}
let q=queries[id.x];let rd=q.direction.xyz;
let canonical=intersectGlobalReliefDistance(${origins?'q.origin.xyz':'vec3f(0.)'},rd,.01,q.interval.w);
let uv=pointHeightCoordinate(globalReliefPointFrame(),${origins?'q.origin.xyz+':''}rd*q.interval.x);
let left=globalReliefField(${origins?'q.origin.xyz+':''}rd*q.interval.y);let right=globalReliefField(${origins?'q.origin.xyz+':''}rd*q.interval.z);
var a=q.interval.y;var b=q.interval.z;
for(var i=0;i<24;i++){let m=(a+b)*.5;if(globalReliefField(${origins?'q.origin.xyz+':''}rd*m)>0.){a=m;}else{b=m;}}
let t=(a+b)*.5;
results[id.x*3u]=vec4f(canonical,globalReliefField(${origins?'q.origin.xyz+':''}rd*q.interval.x),uv);
results[id.x*3u+1u]=vec4f(left,right,t,globalReliefField(${origins?'q.origin.xyz+':''}rd*t));
results[id.x*3u+2u]=vec4f(1234567.,f32(id.x),q.interval.x,length(rd));
}`;
}
export async function buildPointRootQualificationFixture(){
  const input=await loadPlanetMeshFixtureField(),expected=await buildSourceAlignedMeshCases(input);
  const oldBytes=await readFile(join(ROOT,'docs/evidence/source-aligned-mesh-2026-11-01/gpu-report.json'));
  const old=JSON.parse(oldBytes.toString('utf8'));
  if(analyzePlanetMeshSeedReport(old,expected).status!=='PASS')throw Error('Measured mesh provenance failed');
  const code=await createPointRootQualificationShader(),cases=[],buffers=[];
  for(let i=0;i<2;i++){
    const spec=expected.fixture.cases[i],position=['x','y','z'].map(k=>spec.camera.position[k]);
    const settings=new Float32Array([...position.map(v=>-v),Math.hypot(...position)-input.source.radius]);
    const length=Math.hypot(...settings.subarray(0,3));
    const up=Array.from(settings.subarray(0,3),v=>Math.fround(-v/length));
    const packet=input.relief.gpuPacket(input.source.radius,{bodyCenter:[0,0,0],renderOrigin:position});
    const frame=packet.slice(packet[15]+4,packet[15]+36);
    const owner=createPointRootQualifier({frame,samples:input.pointField.copySamples(),radius:input.source.radius,
      camera:{position:{x:0,y:0,z:0},up:{x:up[0],y:up[1],z:up[2]},height:settings[3]}});
    const queries=[],witnesses=[];
    for(const sample of old.cases[i].samples){
      const [x,y]=sample,seed=sample[5];
      if(seed<=0||(x-8)%64||(y-8)%64)continue;
      const u=(x+.5-256)/384*Math.tan(spec.camera.fov*RAD/2),v=-(y+.5-192)/384*Math.tan(spec.camera.fov*RAD/2);
      const dir=['x','y','z'].map(k=>spec.camera.forward[k]+u*spec.camera.right[k]+v*spec.camera.up[k]);
      const n=Math.hypot(...dir),direction=dir.map(v=>Math.fround(v/n));
      const padding=spec.name==='near'?.25:2;
      const a=Math.fround(Math.max(.01,seed-padding)),b=Math.fround(seed+padding);
      const inspection=owner.inspect({origin:{x:0,y:0,z:0},direction:{x:direction[0],y:direction[1],z:direction[2]},
        tRange:[Math.fround(.01),b],bracket:[a,b]});
      queries.push(...direction,0,seed,a,b,b);witnesses.push({x,y,seed,direction,bracket:[a,b],inspection});
    }
    const rayBuffer=new Float32Array(queries),settingsBuffer=new Uint8Array(settings.buffer),packetBuffer=new Uint8Array(packet.buffer);
    const descriptor=(name,bytes)=>({file:spec.name+'-'+name+'.bin',bytes:bytes.byteLength,sha256:hash(bytes)});
    cases.push({name:spec.name,count:witnesses.length,witnesses,
      rays:descriptor('rays',new Uint8Array(rayBuffer.buffer)),settings:descriptor('settings',settingsBuffer),packet:descriptor('packet',packetBuffer)});
    buffers.push({rays:new Uint8Array(rayBuffer.buffer),settings:settingsBuffer,packet:packetBuffer});
  }
  return {fixture:{schema:1,source:input.source,shaderSha256:hash(code),cases,
    scope:'Authored captured raster rays, authentic v3; continuous stored-frame qualification vs real canonical GPU root diagnostics. Not ordinary primary admission, HDR or FPS.'},buffers,code,rasterReportSha256:hash(oldBytes)};
}
export async function stagePointRootQualification(destination){
  const {fixture,buffers,code}=await buildPointRootQualificationFixture();await mkdir(destination,{recursive:true});
  await writeFile(join(destination,'fixture.json'),JSON.stringify(fixture,null,2));await writeFile(join(destination,'root.wgsl'),code);
  await writeFile(join(destination,'index.html'),await readFile(join(ROOT,'tests/point-root-qualification-gpu.html')));
  for(let i=0;i<fixture.cases.length;i++)for(const name of ['rays','settings','packet'])await writeFile(join(destination,fixture.cases[i][name].file),buffers[i][name]);
  return fixture.cases.map(c=>({name:c.name,rays:c.count,candidates:c.witnesses.filter(w=>w.inspection.status==='continuous-model-candidate').length,
    fallbackReasons:c.witnesses.reduce((a,w)=>{if(w.inspection.reason)a[w.inspection.reason]=(a[w.inspection.reason]??0)+1;return a;},{})}));
}
export function analyzePointRootQualification(report,{fixture,buffers,rasterReportSha256},executedFixture=fixture){
  const inputs=f=>({...f,cases:f.cases.map(c=>({...c,witnesses:c.witnesses.map(({inspection,...identity})=>identity)}))});
  if(!isDeepStrictEqual(inputs(executedFixture),inputs(fixture)))throw Error('Executed root fixture input mismatch');
  if(report?.schema!==1||report.status!=='GPU_COMPLETE'||report.phase!=='complete'||!Array.isArray(report.errors)||report.errors.length
    ||!isDeepStrictEqual(report.source,fixture.source)||report.shaderSha256!==fixture.shaderSha256
    ||report.fixtureSha256!==hash(JSON.stringify(executedFixture,null,2))||!Number.isFinite(report.pipelineCreationMs)||report.pipelineCreationMs<=0
    ||!Array.isArray(report.cases)||report.cases.length!==fixture.cases.length)throw Error('Root diagnostic provenance/completion');
  const results=[];
  for(let index=0;index<fixture.cases.length;index++){
    const row=report.cases[index],spec=fixture.cases[index];
    if(row?.name!==spec.name||row.count!==spec.count||row.omittedWords!==spec.count*12||!Array.isArray(row.values)
      ||row.values.length!==spec.count*12||!row.values.every(v=>typeof v==='number'&&Number.isFinite(v)))throw Error('Root diagnostic output/omission');
    const bytes=buffers[index].packet,packet=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
    const frame=packet.slice(packet[15]+4,packet[15]+36);
    let candidateCount=0,signFailures=0,canonicalMisses=0,maxCoordinateError=0,maxCpuGpuRefinementDifference=0,
      maxGpuRefinedFieldResidual=0,maxCanonicalRefinementDifference=0,maxMeshCanonicalDifference=0;
    for(let i=0;i<spec.count;i++){
      const at=i*12,v=row.values,w=spec.witnesses[i];
      if(v[at+8]!==1234567||v[at+9]!==i||v[at+10]!==w.seed||Math.abs(v[at+11]-Math.hypot(...w.direction))>1e-6)throw Error('Root completion marker/query identity');
      if(w.inspection.status!=='continuous-model-candidate')continue;
      candidateCount++;
      if(v[at]<Math.fround(.01)||v[at]>w.bracket[1])canonicalMisses++;
      if(!(v[at+4]>0&&v[at+5]<0)||v[at+6]<w.bracket[0]||v[at+6]>w.bracket[1])signFailures++;
      const coord=pointFieldFrameCoordinate(frame,w.direction.map(n=>n*w.seed));
      if(!coord)throw Error('Qualified seed has no continuous point coordinate');
      maxCoordinateError=Math.max(maxCoordinateError,Math.abs(v[at+2]-coord[0]),Math.abs(v[at+3]-coord[1]));
      maxCpuGpuRefinementDifference=Math.max(maxCpuGpuRefinementDifference,Math.abs(v[at+6]-w.inspection.distance));
      maxGpuRefinedFieldResidual=Math.max(maxGpuRefinedFieldResidual,Math.abs(v[at+7]));
      maxCanonicalRefinementDifference=Math.max(maxCanonicalRefinementDifference,Math.abs(v[at]-v[at+6]));
      maxMeshCanonicalDifference=Math.max(maxMeshCanonicalDifference,Math.abs(v[at]-w.seed));
    }
    results.push({name:spec.name,rays:spec.count,candidateCount,signFailures,canonicalMisses,maxCoordinateError,
      maxCpuGpuRefinementDifference,maxGpuRefinedFieldResidual,maxCanonicalRefinementDifference,maxMeshCanonicalDifference});
  }
  return {status:'OBSERVED',results,pipelineCreationMs:report.pipelineCreationMs,shaderSha256:fixture.shaderSha256,rasterReportSha256,
    scope:'Finite marked canonical GPU diagnostics and continuous-model metrics only. No continuous GPU-f32 monotonicity certificate, tolerance-band equivalence, image, cost or primary admission.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [command,path,executedFixturePath]=process.argv.slice(2);
  if(command==='stage'&&path)console.log(JSON.stringify(await stagePointRootQualification(resolve(path)),null,2));
  else if(command==='analyze'&&path&&executedFixturePath)console.log(JSON.stringify(analyzePointRootQualification(
    JSON.parse(await readFile(resolve(path),'utf8')),await buildPointRootQualificationFixture(),
    JSON.parse(await readFile(resolve(executedFixturePath),'utf8'))),null,2));
  else throw Error('Usage: point-root-qualification-fixture.mjs stage <served-dir> | analyze <raw-report> <executed-fixture>');
}
