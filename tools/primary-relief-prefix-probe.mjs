import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadArchivedFrustumDepth} from './analyze-frustum-depth-residual.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export function primaryPrefixFixture(){
  const zip=readFileSync(new URL('../docs/evidence/primary-segment-feasibility-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),'e2b7948939f489e8042b12712dfb60a2d4ca23d7c757039d979b10e9f55e8076');
  const files=unzipSync(zip),captured=JSON.parse(Buffer.from(files['probe/report.json']));
  const f=loadArchivedFrustumDepth(),d=f.field[15],camera=f.field[d+37];
  const pitch=descriptor=>f.u[89]*Math.min(1/Math.abs(f.field[descriptor+23]),Math.abs(f.field[descriptor+25]/f.field[descriptor+22]));
  const span=Math.min(pitch(d),pitch(camera));assert.ok(Number.isFinite(span)&&span>0&&span<1000);
  const frame={cameraPosition:Array.from(f.u.slice(4,7)),bodyCenter:Array.from(f.u.slice(56,59)),bodyRadius:f.u[89],cameraHeight:f.u[59]};
  const envelope=buildComposedReliefEnvelope(f.field,{affineVertical:true,heightPolynomial:true,supportCrossings:true,tightSmoothstep:true});
  const rows=captured.rows.map(row=>{
    const end=Math.min(row.t1,row.t0+span);
    const bound=envelope.querySegment({...frame,origin:row.origin,direction:row.direction,t0:row.t0,t1:end});
    return {pixel:[row.x,row.y],t0:row.t0,end,bound};
  });
  return {f,rows,span,input:Float32Array.from(rows.flatMap(row=>[...row.pixel,0,0]))};
}
export function firstConservativeStepFunction(source,selector){
  const root=selector.functionRange(source,'intersectGlobalReliefDistance').text;
  const head='fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32';
  const split='  var retryConservative = false;',rateStart='    var rate = trace.y * rdLen;';
  const rateEnd='    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);';
  for(const anchor of [head,split,rateStart,rateEnd])assert.equal(root.split(anchor).length,2,'Canonical first-step anchor drift');
  const prefix=root.slice(0,root.indexOf(split)).replace(head,head.replace('intersectGlobalReliefDistance','airFirstConservativeStep').replace('-> f32','-> vec4f'))
    .replaceAll('return miss;','return vec4f(-1.0,0.0,0.0,-1.0);');
  const rate=root.slice(root.indexOf(rateStart),root.indexOf(rateEnd));
  return prefix+`
  if(abs(f)<=max(0.05,abs(t)*1e-6)){return vec4f(f,0.0,0.0,t);}
`+rate+`
  return vec4f(f,rate,min(abs(f)/rate,trace.z/rdLen),t);
}`;
}
export async function primaryPrefixStepShader(f){
  const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
  return s.selectStageModuleSource(f.source+firstConservativeStepFunction(f.source,s)+`
@group(1) @binding(30) var<storage,read> airPrefixInputs:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> airPrefixOutputs:array<vec4f>;
@compute @workgroup_size(64) fn airPrefixMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&airPrefixInputs)){return;}let p=airPrefixInputs[gid.x];
  let rd=proCameraRay(proScreenUv(vec2i(p.xy),vec2u(uResolution())),vec2f(0.0),0.0);
  airPrefixOutputs[gid.x]=airFirstConservativeStep(uCamPos(),rd,0.01,1e12);
}`,'airPrefixMain');
}
export function checkPrimaryPrefix(fixture,raw){
  assert.equal(raw.length,fixture.rows.length*16);
  const rows=fixture.rows.map((row,i)=>{
    const [field,rate,baselineSpan,start]=[0,4,8,12].map(k=>raw.readFloatLE(i*16+k));
    assert.ok([field,rate,baselineSpan,start].every(Number.isFinite));
    assert.equal(start,row.t0);assert.ok(rate>0&&baselineSpan>0);
    return {...row,field,rate,baselineSpan,prefixSpan:row.end-row.t0,
      positiveInCpuModel:row.bound.status==='bounded'&&row.bound.field.min>0,
      longerThanBaseline:row.end-row.t0>baselineSpan};
  });
  return {sourceCellSpan:fixture.span,queries:rows.length,rows,
    positive:rows.filter(row=>row.positiveInCpuModel).length,
    longerThanBaseline:rows.filter(row=>row.longerThanBaseline).length,
    gpuFieldCertified:false,visibilityAccepted:false,fpsAccepted:false,ordinaryAccepted:false};
}
async function run(dawn,out){
  await mkdir(out);const fixture=primaryPrefixFixture(),source=await primaryPrefixStepShader(fixture.f);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  await save('source.wgsl',source);await save('input.bin',fixture.input);
  const result=await runTerrainStorageProbe(dawn,{source,entryPoint:'airPrefixMain',uniforms:fixture.f.u,field:fixture.f.field,
    input:fixture.input,outputBytes:fixture.rows.length*16,workgroups:Math.ceil(fixture.rows.length/64)});
  await save('output.bin',result.bytes);const report=checkPrimaryPrefix(fixture,result.bytes);
  await save('report.json',{...report,errors:result.errors,diagnostics:result.diagnostics});
  console.log(JSON.stringify({positive:report.positive,longerThanBaseline:report.longerThanBaseline,span:report.sourceCellSpan,
    baselineSpans:report.rows.map(row=>row.baselineSpan)}));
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
