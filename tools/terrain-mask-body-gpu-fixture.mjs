import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { applyTerrainMaskPrefix } from '../shaders/webgpu/terrain-mask-prefix.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';
const MARKER = 0x544d4231;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function bounded(path, maximum) {
  if ((await stat(path)).size > maximum) throw Error('Body fixture input budget');
  const bytes = await readFile(path); if (bytes.length > maximum) throw Error('Body fixture input budget'); return bytes;
}
export async function createTerrainMaskBodyFixture(atmosphereDirectory, leavesDirectory, { omitCandidate = false, cost = false } = {}) {
  if(cost&&omitCandidate)throw Error('Cost arm must execute the candidate');
  const inputs = {};
  for (const name of ['receipt.json','uniforms.bin','terrain.bin','relief.bin']) inputs[name] = await bounded(join(atmosphereDirectory,name),64*1024*1024);
  const receipt = JSON.parse(inputs['receipt.json']);
  for (const name of ['uniforms','terrain','relief']) if (sha(inputs[name+'.bin']) !== receipt.inputSHA256?.[name]) throw Error('Captured body input hash: '+name);
  if (inputs['uniforms.bin'].length !== 496 || inputs['terrain.bin'].length !== receipt.terrainStorageBytes) throw Error('Captured body ABI');
  const leafReceipt = JSON.parse(await bounded(join(leavesDirectory,'receipt.json'),65536));
  const leafUniforms = await bounded(join(leavesDirectory,'uniforms.bin'),65536);
  const leafRelief = await bounded(join(leavesDirectory,'relief.bin'),64*1024*1024);
  const leaves = await bounded(join(leavesDirectory,'leaves.bin'),32*1024*1024);
  if (!Number.isSafeInteger(leafReceipt.actualSurfacePositions) || leafReceipt.actualSurfacePositions < 1 || leafReceipt.actualSurfacePositions > 32768
    || leaves.length !== leafReceipt.actualSurfacePositions*384 || !leafUniforms.equals(inputs['uniforms.bin'])
    || leafRelief.length !== inputs['relief.bin'].length+64 || !leafRelief.subarray(0,inputs['relief.bin'].length).equals(inputs['relief.bin'])
    || leafRelief.subarray(inputs['relief.bin'].length).some(value=>value!==0)) throw Error('Captured leaves/source correspondence');
  const rows = [], add=(name,ro,rd,{mustSkip=false,mustFallback=false}={})=>{
    if([...ro,...rd].some(v=>!Number.isFinite(v)))throw Error('Nonfinite body ray');
    rows.push({name,ro:ro.map(Math.fround),rd:rd.map(Math.fround),mustSkip,mustFallback});
  };
  for(let i=0;i<leafReceipt.actualSurfacePositions;i++){
    // Pinned compact384B layout: leaf208, origin0, direction16. No fabricated hit.
    const at=i*384+208;
    add('captured-expand',Array.from({length:3},(_,j)=>leaves.readFloatLE(at+j*4)),Array.from({length:3},(_,j)=>leaves.readFloatLE(at+16+j*4)));
  }
  const uniforms=inputs['uniforms.bin'],vector=(offset)=>Array.from({length:3},(_,i)=>uniforms.readFloatLE((offset+i)*4));
  const camera=vector(4),forward=vector(72),right=vector(76),up=vector(80);
  const width=uniforms.readFloatLE(0),height=uniforms.readFloatLE(4),fov=uniforms.readFloatLE(28)*Math.PI/180;
  const normalized=v=>v.map(x=>x/Math.hypot(...v));
  for(let y=0;y<16;y++)for(let x=0;x<24;x++){
    const a=(2*(x+.5)/24-1)*width/height*Math.tan(fov/2),b=(1-2*(y+.5)/16)*Math.tan(fov/2);
    add('reconstructed-primary',camera,normalized(forward.map((v,i)=>v+a*right[i]+b*up[i])));
  }
  const terrain=inputs['terrain.bin'];
  if(terrain.readFloatLE(0)!==1||terrain.readFloatLE(4)!==1)throw Error('Current witness expects captured single resident patch');
  const read=i=>terrain.readFloatLE(i*4),origin=[read(10),read(11),read(12)],east=[read(13),read(14),read(15)],patchUp=[read(16),read(17),read(18)],south=[read(19),read(20),read(21)];
  for(let x=-400;x<=400;x+=100)for(let z=-400;z<=400;z+=100){
    const ro=origin.map((v,i)=>v+east[i]*x+south[i]*z+patchUp[i]*100);
    add('patch-interior',ro,patchUp.map(v=>-v),{mustSkip:true});
    add('patch-interior-nonunit',ro,patchUp.map(v=>-2.5*v),{mustSkip:true});
  }
  for(const x of [-512.1,-512,-511.999,511.999,512,512.1]) add('edge/outside',origin.map((v,i)=>v+east[i]*x+patchUp[i]*100),patchUp.map(v=>-v),{mustFallback:true});
  add('outward',camera,patchUp,{mustFallback:true});
  const rays=Buffer.alloc(rows.length*48);
  rows.forEach((row,i)=>{
    [...row.ro,0,...row.rd,0].forEach((value,j)=>rays.writeFloatLE(value,i*48+j*4));
    rays.writeUInt32LE(i,i*48+32);
  });
  const {ray,manifest,builder,window}=await loadRayTransport('specular');
  const raw=manifest.buildRayPassWGSL(ray,'specular',{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
  const referenceFunctions=['intersectGravityBodyHit','intersectGravityBodyDistanceHit'].map(name=>builder.functionRange(raw,name).text.replace('fn '+name+'(', 'fn prefixReference'+name+'(')).join('\n');
  const transformed=applyTerrainMaskPrefix(raw,builder.functionRange);
  const candidate=cost?transformed:transformed.replaceAll('    out.t = terrain.x; out.isTerrain = 1.0; out.normal = terrain.yzw;','    prefixBodySkipped++;\n    out.t = terrain.x; out.isTerrain = 1.0; out.normal = terrain.yzw;');
  if(!cost&&candidate===transformed)throw Error('Skip witness anchor drift');
  function code(isCandidate){
    const selected=isCandidate?candidate:raw;
    const query=omitCandidate&&isCandidate?'GravityBodyHit(-1.0,0.0,vec3f(0.0))':`${isCandidate?'':'prefixReference'}intersectGravityBodyHit(input.origin.xyz,input.direction.xyz)`;
    const distance=omitCandidate&&isCandidate?'GravityBodyHit(-1.0,0.0,vec3f(0.0))':`${isCandidate?'':'prefixReference'}intersectGravityBodyDistanceHit(input.origin.xyz,input.direction.xyz)`;
    let module=window.EngineWgslModuleSelector.selectStageModuleSource(selected+'\n'+referenceFunctions+`
var<private> prefixBodySkipped:u32=0u;
struct BodyProbeRay {origin:vec4f,direction:vec4f,address:vec4u}
struct BodyProbeResult {hit:vec4f,extra:vec4f,stamp:vec4u}
@group(3) @binding(0) var<storage,read> prefixBodyRays:array<BodyProbeRay>;
@group(3) @binding(1) var<storage,read_write> prefixBodyResults:array<BodyProbeResult>;
@compute @workgroup_size(32)
fn prefixBodyMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&prefixBodyRays)){return;}
 prefixBodySkipped=0u;let input=prefixBodyRays[id.x];let hit=${query};let distance=${distance};
 let tag=bitcast<u32>(u.bodyCenterRadius.w)^bitcast<u32>(terrainPatch[0])^bitcast<u32>(globalRelief[0]);
 prefixBodyResults[id.x]=BodyProbeResult(vec4f(hit.t,hit.normal),vec4f(hit.isTerrain,distance.t,distance.isTerrain,f32(prefixBodySkipped)),vec4u(id.x,input.address.x,tag,${MARKER}u));
}`, 'prefixBodyMain');
    if(cost)module=module.replace('var<private> prefixBodySkipped:u32=0u;','').replace('prefixBodySkipped=0u;','').replace('f32(prefixBodySkipped)','0.0');
    if(cost&&module.includes('prefixBodySkipped'))throw Error('Instrumented cost source');
    return module;
  }
  const fixture={schema:1,entryPoint:'prefixBodyMain',code:code(false),comparisonCode:code(true),
    buffers:[{id:'uniforms',path:'uniforms.bin',kind:'uniform'},{id:'terrain',path:'terrain.bin',kind:'storage'},{id:'relief',path:'relief.bin',kind:'storage'},{id:'rays',path:'rays.bin',kind:'storage'},{id:'result',size:rows.length*48,kind:'storage'}],
    groups:[[{binding:0,buffer:'uniforms'},{binding:16,buffer:'terrain'},{binding:18,buffer:'relief'}],[],[],[{binding:0,buffer:'rays'},{binding:1,buffer:'result'}]],
    dispatch:[Math.ceil(rows.length/32),1,1],output:'result',outputBytes:rows.length*48,completion:{strideWords:12,offsetWords:11,value:MARKER}};
  const reference={rows:rows.map(({name,mustSkip,mustFallback})=>({name,mustSkip,mustFallback})),count:rows.length,omitCandidate,
    capturedExpandCount:leafReceipt.actualSurfacePositions,sourceCapture:receipt.captureSHA256,
    inputSHA256:Object.fromEntries(Object.entries(inputs).map(([n,b])=>[n,sha(b)])),leavesSHA256:sha(leaves),
    scope:'Full CURRENT body t/normal/terrain ownership and distance t/ownership on authentic matched terrain+relief resources plus captured/reconstructed/controlled rays. Instrumented skip witness: paired timings NOT performance acceptance.'};
  if(cost){reference.cost=true;reference.scope='Full current body queries, identical corpus and resources; uninstrumented isolated AB/BA query-kernel cost, NOT frame time or FPS.';}
  return{files:{'uniforms.bin':uniforms,'terrain.bin':terrain,'relief.bin':inputs['relief.bin'],'rays.bin':rays,'fixture.json':Buffer.from(JSON.stringify(fixture)),'reference.json':Buffer.from(JSON.stringify(reference,null,2))},reference};
}
export function verifyTerrainMaskBodyReport(report,reference,{resourceStamp,requireMiss=true}={}){
  if(!Number.isSafeInteger(reference.count)||reference.count<1||reference.rows?.length!==reference.count
    ||!Number.isInteger(resourceStamp)||resourceStamp<0||resourceStamp>0xffffffff
    ||report.status!=='PASS'||report.errors?.length!==0||report.completionRecords!==reference.count||report.words?.length!==reference.count*12||report.comparisonWords?.length!==reference.count*12
    ||[...report.words,...report.comparisonWords].some(w=>!Number.isInteger(w)||w<0||w>0xffffffff))throw Error('Body report shape/completion');
  const view=new DataView(new ArrayBuffer(4)),f=w=>{view.setUint32(0,w,true);return view.getFloat32(0,true);};
  let differences=0,skippedRows=0,firstDifference=null,fallbackRows=0,hits=0,misses=0;
  reference.rows.forEach((row,i)=>{
    const at=i*12;
    for(const words of [report.words,report.comparisonWords])if(words[at+8]!==i||words[at+9]!==i||words[at+10]!==resourceStamp||words[at+11]!==MARKER||words.slice(at,at+8).some(w=>!Number.isFinite(f(w))))throw Error('Body row marker/numerics');
    const skipped=f(report.comparisonWords[at+7]);
    if(f(report.words[at+7])!==0||!(reference.cost?[0]:[0,2]).includes(skipped))throw Error('Invalid body skip witness');
    // Interior placement does not guarantee a canonical triangle hit (for example,
    // exact cell vertices). A miss must retain fallback, never fabricate terrain.
    const expectedInteriorSkip=f(report.words[at])>=0?2:0;
    if(!reference.cost&&(row.mustSkip&&skipped!==expectedInteriorSkip||row.mustFallback&&skipped!==0))throw Error('Body branch witness failed at '+i+'/'+row.name);
    if(skipped)skippedRows++;else fallbackRows++;
    if(f(report.words[at])>=0)hits++;else misses++;
    for(let j=0;j<12;j++)if(j!==7&&report.words[at+j]!==report.comparisonWords[at+j]){differences++;firstDifference??={row:i,kind:row.name,column:j,baseline:f(report.words[at+j]),candidate:f(report.comparisonWords[at+j])};}
  });
  if(typeof requireMiss!=='boolean'||!hits||requireMiss&&!misses||!reference.cost&&!skippedRows||!fallbackRows)throw Error('Nondiscriminating body corpus');
  return{status:differences?'FAIL':'PASS',differences,firstDifference,skippedRows,fallbackRows,hits,misses,scope:reference.scope,
    timingAccepted:false,portableCertificateAccepted:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [mode,atmosphere,leaves,output,arg,...extra]=process.argv.slice(2),omitCandidate=mode?.endsWith('-control'),cost=mode?.endsWith('-cost');
 if(!atmosphere||!leaves||!output||extra.length||!['generate','run','verify','generate-control','run-control','verify-control','generate-cost','run-cost','verify-cost'].includes(mode))throw Error('Expected mode atmosphere-dir leaves-dir output-dir [executor/report]');
 const data=await createTerrainMaskBodyFixture(resolve(atmosphere),resolve(leaves),{omitCandidate,cost}),dir=resolve(output);
 if(mode.startsWith('generate')){await mkdir(dir,{recursive:true});for(const[n,b]of Object.entries(data.files))await writeFile(join(dir,n),b);console.log(JSON.stringify({count:data.reference.count,captured:data.reference.capturedExpandCount}));}
 else if(mode.startsWith('run'))console.log(await executeGpuBufferFixture(dir,arg,data.files));
 else{const resourceStamp=(data.files['uniforms.bin'].readUInt32LE(59*4)^data.files['terrain.bin'].readUInt32LE(0)^data.files['relief.bin'].readUInt32LE(0))>>>0;
  const result=verifyTerrainMaskBodyReport(await readExecutedGpuBufferFixture(dir,arg,data.files),data.reference,{resourceStamp});console.log(JSON.stringify(result));if(result.status!=='PASS')process.exitCode=1;}
}
