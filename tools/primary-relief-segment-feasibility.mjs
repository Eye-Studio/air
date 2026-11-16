import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadArchivedFrustumDepth} from './analyze-frustum-depth-residual.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

export function primaryExhaustedPixels(){
  const zip=readFileSync(new URL('../docs/evidence/seeded-root-work-20261115.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),'d12391b80b9eb19a1095d986dcc0aee757094be8db883b0c100cf41d1aaeb483');
  const files=unzipSync(zip),work=Buffer.from(files['probe/covered-work.bin']),pixels=[];
  assert.equal(work.length,512*320*4);let exhausted=0;
  for(let y=0;y<320;y++){
    const columns=[];
    for(let x=0;x<512;x++)if(work.readUInt32LE((y*512+x)*4)>>>31){columns.push(x);exhausted++;}
    if(columns.length)for(const x of new Set([columns[0],columns[Math.floor(columns.length/2)],columns.at(-1)]))pixels.push([x,y]);
  }
  assert.equal(exhausted,1989);assert.ok(pixels.length>0&&pixels.length<=21);
  return pixels;
}
export function analyzePrimarySegments(f,bytes,pixels){
  assert.equal(bytes.length,pixels.length*48);
  const envelope=buildComposedReliefEnvelope(f.field,{affineVertical:true,heightPolynomial:true,supportCrossings:true,tightSmoothstep:true});
  const frame={cameraPosition:Array.from(f.u.slice(4,7)),bodyCenter:Array.from(f.u.slice(56,59)),bodyRadius:f.u[89],cameraHeight:f.u[59]};
  const rows=pixels.map(([x,y],i)=>{
    const at=i*48,vector=offset=>[0,1,2].map(k=>bytes.readFloatLE(at+offset+k*4));
    const origin=vector(0),direction=vector(16),t0=bytes.readFloatLE(at+32),t1=bytes.readFloatLE(at+36);
    assert.equal(bytes.readFloatLE(at+12),1);assert.equal(bytes.readFloatLE(at+28),1);
    assert.equal(bytes.readFloatLE(at+40),x);assert.equal(bytes.readFloatLE(at+44),y);
    assert.deepEqual(origin,frame.cameraPosition);assert.ok(direction.every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...direction)-1)<2e-5);
    assert.ok(Number.isFinite(t0)&&Number.isFinite(t1)&&t0>=0&&t1>=t0);
    if(t1>1e7)return {x,y,origin,direction,t0,t1,status:'unsupported-segment',queries:0};
    const reasons={},classification=classifyEnvelopeRay({t0,t1,maxQueries:8,minSpan:.25,maxDepth:32,stopAtFirstUnresolved:true,
      query(a,b){
        const bound=envelope.querySegment({...frame,origin,direction,t0:a,t1:b});
        if(bound.status==='unknown')reasons[bound.reason]=(reasons[bound.reason]??0)+1;
        return bound;
      }});
    return {x,y,origin,direction,t0,t1,classification,reasons,status:classification.status,queries:classification.queries};
  });
  return {rows,queries:rows.reduce((sum,row)=>sum+row.queries,0),clear:rows.filter(row=>row.status==='clear').length,
    blocked:rows.filter(row=>row.status==='blocked').length,unknown:rows.filter(row=>row.status==='unknown').length,
    unsupported:rows.filter(row=>row.status==='unsupported-segment').length,
    ordinaryAccepted:false,gpuFieldCertified:false,visibilityAccepted:false,fpsAccepted:false,
    scope:'Actual GPU primary rays, bounded CPU canonical operation-model feasibility only; not GPU field enclosure, complete cohort, full consumer or timing acceptance.'};
}
export async function primarySegmentShader(f,pixels){
  const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
  return selector.selectStageModuleSource(f.source+`
@group(1) @binding(30) var<storage,read> airSegmentInputs:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> airSegmentResults:array<vec4f>;
@compute @workgroup_size(64) fn airSegmentMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${pixels.length}u){return;}
  let p=airSegmentInputs[gid.x];let origin=uCamPos();
  let rd=proCameraRay(proScreenUv(vec2i(p.xy),vec2u(uResolution())),vec2f(0.0),0.0);
  let shell=intersectGravityBodyShellRange(origin,rd,uGravityBodyRadius()+globalRelief[5]);
  airSegmentResults[gid.x*3u]=vec4f(origin,1.0);
  airSegmentResults[gid.x*3u+1u]=vec4f(rd,1.0);
  airSegmentResults[gid.x*3u+2u]=vec4f(max(0.01,shell.x),min(1e12,shell.y),p.xy);
}`,'airSegmentMain');
}
async function run(dawn,out){
  await mkdir(out);const f=loadArchivedFrustumDepth(),pixels=primaryExhaustedPixels();
  const input=Float32Array.from(pixels.flatMap(([x,y])=>[x,y,0,0])),source=await primarySegmentShader(f,pixels);
  const save=(n,value)=>writeFile(join(out,n),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  await save('source.wgsl',source);await save('input.bin',input);await save('pixels.json',pixels);
  const result=await runTerrainStorageProbe(dawn,{source,entryPoint:'airSegmentMain',uniforms:f.u,field:f.field,input,
    outputBytes:pixels.length*48,workgroups:Math.ceil(pixels.length/64)});
  await save('output.bin',result.bytes);
  const report=analyzePrimarySegments(f,result.bytes,pixels);await save('report.json',{...report,errors:result.errors,diagnostics:result.diagnostics,sourceArchives:f.sourceArchives});
  console.log(JSON.stringify({rays:pixels.length,queries:report.queries,clear:report.clear,blocked:report.blocked,unknown:report.unknown,
    reasons:report.rows.map(row=>({pixel:[row.x,row.y],reasons:row.reasons,first:row.classification?.firstUnresolved}))}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
  if(child==='child')await run(resolve(dawn),resolve(out));
  else{
    await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:90000,onOutput:(name,b)=>logs[name].push(b)});
    for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
