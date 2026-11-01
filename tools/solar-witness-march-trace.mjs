import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import vm from 'node:vm';
import {buildSolarWitnessBodyReplay} from './solar-witness-body-replay.mjs';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';

const ENTRY='solarWitnessMarchTraceMain',MARKER=1150959616,LIMIT=72*1024*1024;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const SOLAR_MARCH_REASONS=Object.freeze({disabled:1,radius:2,shell:3,direction:4,initialTolerance:5,
  endpointTolerance:6,bracket:7,exit:8,cap:9});
export const SOLAR_MARCH_LAYOUT=Object.freeze(['rawRelief','masked','reason','iteration','attempts','retries','stagnations',
  'committedT','committedF','rate','reach','traceW','tEnter','tExit','probeT','probeF','rdLen','terrain','body','marker']);
const tag=text=>'/* solarMarchTrace:begin */'+text+'/* solarMarchTrace:end */';
function append(text,anchor,addition){
  if(text.split(anchor).length!==2)throw Error('March trace anchor drift: '+anchor);
  return text.replace(anchor,anchor+tag(addition));
}
function pinned(selector,source,name,expected){
  const r=selector.functionRange(source,name);
  if(!r||!Number.isInteger(r.start)||!Number.isInteger(r.end)||r.start<0||r.end<=r.start
    ||r.end>source.length||source.slice(r.start,r.end)!==r.text)throw Error('March function range drift');
  let hash=2166136261;
  for(const c of r.text.replace(/\bsolarSkyBody_/g,''))hash=Math.imul(hash^c.charCodeAt(0),16777619)>>>0;
  if(hash!==expected)throw Error('March policy pin drift: '+name);return r;
}
function instrument(text){
  let output=text;
  for(const [anchor,reason]of [
    ['if (!globalReliefEnabled()) { ',1],['if (R < 0.5) { ',2],['if (!(tEnter <= tExit)) { ',3],
    ['if (!(rdLen > 1.0e-12)) { ',4],['if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {\n',5],
    ['if (abs(fNext) <= tol) {\n',6],['      return tHit;',7],
    ['if (tNext >= tExit - 1.0e-12) { ',8]]){
    if(reason===7){
      if(output.split(anchor).length!==2)throw Error('March bracket return drift');
      output=output.replace(anchor,tag('solarMarchReason=7u;')+anchor);
    }else output=append(output,anchor,'solarMarchReason='+reason+'u;');
  }
  output=append(output,'  if (tEnter < 0.0) { tEnter = 0.0; }',
    'solarMarchEnter=tEnter;solarMarchExit=tExit;');
  output=append(output,'  let rdLen = length(rd);','solarMarchRdLen=rdLen;');
  output=append(output,'  var retryConservative = false;',
    'solarMarchT=t;solarMarchF=f;solarMarchReach=trace.z;solarMarchW=trace.w;');
  output=append(output,'  for (var i = 0; i < stepLimit; i = i + 1) {',
    'solarMarchIteration=u32(i);solarMarchAttempts++;');
  output=append(output,'    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);',
    'solarMarchRate=rate;solarMarchReach=trace.z;solarMarchW=trace.w;');
  output=append(output,'    var tNext = min(t + stepT, tExit);',
    'solarMarchProbeT=tNext;if(tNext<=t){solarMarchStagnations++;}');
  output=append(output,'    let fNext = nextTrace.x;','solarMarchProbeF=fNext;');
  output=append(output,'      retryConservative = true;','solarMarchRetries++;');
  output=append(output,'    trace = nextTrace;','solarMarchT=t;solarMarchF=f;');
  const final='  return miss;\n}';
  if(output.split(final).length!==2)throw Error('March cap return drift');
  return output.replace(final,tag('solarMarchReason=9u;')+final);
}
function select(selector,source){
  let code=selector.selectStageModuleSource(source,ENTRY),masked=selector.maskStageComments(code);
  const declarations=[...masked.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+([A-Za-z_]\w*)\s*:[^;]+;/g)];
  let uses=masked;
  for(const r of [...declarations].reverse())uses=uses.slice(0,r.index)+uses.slice(r.index+r[0].length);
  for(const r of [...declarations].reverse())if(!new RegExp('\\b'+r[3]+'\\b').test(uses))code=code.slice(0,r.index)+code.slice(r.index+r[0].length);
  const bindings=[...selector.maskStageComments(code).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m=>m[1]+':'+m[2]).sort();
  if(JSON.stringify(bindings)!==JSON.stringify(['0:0','0:16','0:18','3:0','3:1']))throw Error('March trace unsupported resource closure');
  return code;
}

/** INSTRUMENTED control-flow witness, never a timing kernel. committedT/F are
 * the accepted state before a terminal branch (or after the final cap update).
 * rate/reach/W describe the LAST attempted step, probeT/F its proposed endpoint.
 * One root invocation only. The original mask and explicit terrain query then
 * reconstruct the body-distance selection without a second root march.
 */
export async function buildSolarWitnessMarchTrace(decoded,arm='baseline'){
  const replay=await buildSolarWitnessBodyReplay(decoded,arm),context={window:{}};vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector,source=replay.source;
  if(/\bsolarMarch/.test(selector.maskStageComments(source)))throw Error('March instrumentation collision');
  const prefix=replay.bodyFunction.startsWith('solarSkyBody_')?'solarSkyBody_':'';
  const root=prefix+'intersectGlobalReliefDistance';
  const body=prefix+'intersectGravityBodyDistanceHit';
  const original=pinned(selector,source,root,0xb3525c92);
  pinned(selector,source,body,0x3e6a122c);
  for(const constant of ['const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;','const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;']){
    if(source.split(constant).length!==2)throw Error('March solver constant drift');
  }
  const modified=source.slice(0,original.start)+instrument(original.text)+source.slice(original.end);
  const globals=`
var<private> solarMarchReason:u32=0u;var<private> solarMarchIteration:u32=0u;
var<private> solarMarchAttempts:u32=0u;var<private> solarMarchRetries:u32=0u;var<private> solarMarchStagnations:u32=0u;
var<private> solarMarchT:f32=0.0;var<private> solarMarchF:f32=0.0;
var<private> solarMarchRate:f32=0.0;var<private> solarMarchReach:f32=0.0;var<private> solarMarchW:f32=0.0;
var<private> solarMarchEnter:f32=0.0;var<private> solarMarchExit:f32=0.0;
var<private> solarMarchProbeT:f32=0.0;var<private> solarMarchProbeF:f32=0.0;var<private> solarMarchRdLen:f32=0.0;
@group(3) @binding(0) var<storage,read> solarMarchDirections:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> solarMarchOutput:array<vec4f>;
@compute @workgroup_size(32)
fn ${ENTRY}(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&solarMarchDirections)){return;}
 let rd=solarMarchDirections[id.x].xyz;
 let ro=uCamPos()+normalize(uCamPos()-uBodyCenter())*SURFACE_RAY_BIAS;
 let raw=${root}(ro,rd,0.01,1.0e12);
 var masked=false;if(raw>0.01){masked=gravityBodySphereRootMasked(ro,rd,raw);}
 let terrainMin=terrainExplicitRayMinT(ro);
 let terrain=intersectTerrainPatch(ro,rd,terrainMin,1.0e12).x;
 var bodyHit=-1.0;
 if(uGravityBodyRadius()>=0.5){
   if(globalReliefEnabled()){
     if(raw>0.01 && !masked){bodyHit=raw;}
   }else{
     let shell=intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius());
     if(shell.x>0.01 && !gravityBodySphereRootMasked(ro,rd,shell.x)){bodyHit=shell.x;}
     else if(shell.y>0.01 && !gravityBodySphereRootMasked(ro,rd,shell.y)){bodyHit=shell.y;}
   }
   if(terrain>terrainMin && (bodyHit<0.0 || terrain<bodyHit)){bodyHit=terrain;}
 }
 solarMarchOutput[id.x*5u]=vec4f(raw,select(0.0,1.0,masked),f32(solarMarchReason),f32(solarMarchIteration));
 solarMarchOutput[id.x*5u+1u]=vec4f(f32(solarMarchAttempts),f32(solarMarchRetries),f32(solarMarchStagnations),solarMarchT);
 solarMarchOutput[id.x*5u+2u]=vec4f(solarMarchF,solarMarchRate,solarMarchReach,solarMarchW);
 solarMarchOutput[id.x*5u+3u]=vec4f(solarMarchEnter,solarMarchExit,solarMarchProbeT,solarMarchProbeF);
 solarMarchOutput[id.x*5u+4u]=vec4f(solarMarchRdLen,terrain,bodyHit,1234.0);
}`;
  return {...replay,code:select(selector,modified+globals),entryPoint:ENTRY,outputBytes:80,
    stepLimit:new DataView(replay.relief.buffer,replay.relief.byteOffset,replay.relief.byteLength).getFloat32(0,true)>=3?1024:192,
    completion:{strideWords:20,offsetWords:19,value:MARKER},layout:SOLAR_MARCH_LAYOUT,reasons:SOLAR_MARCH_REASONS,
    originalFunction:original.text,originalFunctionSHA256:sha(original.text),capturedSourceSHA256:sha(source),
    scope:'INSTRUMENTED single captured SKY initial relief march + original mask/explicit terrain selection. NOT cost/FPS. Instrumentation may change compilation: final body word MUST match the retained uninstrumented replay before assigning a mechanism. Not nearest-root or quality acceptance.'};
}

export function analyzeSolarWitnessMarchTrace(report,{expectedBodyWord,stepLimit=1024}={}){
  if(!Number.isInteger(expectedBodyWord)||expectedBodyWord<0||expectedBodyWord>0xffffffff)throw TypeError('Retained uninstrumented body word required');
  if(![192,1024].includes(stepLimit))throw TypeError('Captured canonical step limit required');
  if(report?.status!=='PASS'||!Array.isArray(report.errors)||report.errors.length||report.completionRecords!==1
    ||!Array.isArray(report.words)||report.words.length!==20||report.words[19]!==MARKER
    ||!report.words.every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff))throw Error('March trace report/marker/errors');
  if(report.words[18]!==expectedBodyWord)return {status:'REJECT',reason:'instrumented-body-word-differs',mechanismEligible:false};
  const view=new DataView(new ArrayBuffer(80));report.words.forEach((word,i)=>view.setUint32(i*4,word,true));
  const values=Array.from({length:20},(_,i)=>view.getFloat32(i*4,true));
  if(!values.every(Number.isFinite))throw Error('Nonfinite march diagnostic');
  const row=Object.fromEntries(SOLAR_MARCH_LAYOUT.map((name,i)=>[name,values[i]]));
  if(!Number.isInteger(row.reason)||row.reason<1||row.reason>9||![row.masked,row.traceW].every(v=>v===0||v===1)
    ||!['iteration','attempts','retries','stagnations'].every(key=>Number.isInteger(row[key])&&row[key]>=0)
    ||row.attempts>stepLimit||row.retries>row.attempts||row.stagnations>row.attempts
    ||row.iteration!==(row.attempts?row.attempts-1:0)
    ||(row.reason<=5&&row.attempts!==0)||(row.reason>=6&&row.attempts===0)
    ||(row.reason===9&&row.attempts!==stepLimit)
    ||([1,2,3,4,8,9].includes(row.reason)&&row.rawRelief!==-1))throw Error('Incoherent march reason/counters');
  return {status:'MATCHED_TRACE',diagnostic:row,mechanismEligible:true,
    limitation:'Instrumented final body matches retained bits; trace is diagnostic, not a nearest-root, numerical or quality certificate'};
}

export async function stageSolarWitnessMarchTrace(input,destination,arm='baseline'){
  const stored=await readFile(resolve(input));if(stored.length>LIMIT+256*1024+12)throw RangeError('Stored witness budget');
  const bytes=new Uint8Array(input.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:LIMIT+256*1024+12}):stored);
  const replay=await buildSolarWitnessMarchTrace(await unpackSolarWitness(bytes),arm),out=resolve(destination);await mkdir(out);
  const inputs={uniform:replay.uniforms,terrain:replay.terrain,relief:replay.relief,directions:replay.directions};
  const fixture={schema:1,entryPoint:replay.entryPoint,code:replay.code,
    buffers:Object.keys(inputs).map(id=>({id,path:id+'.bin',kind:id==='uniform'?'uniform':'storage'})).concat({id:'output',size:80,kind:'storage'}),
    groups:[[{binding:0,buffer:'uniform'},{binding:16,buffer:'terrain'},{binding:18,buffer:'relief'}],[],[],
      [{binding:0,buffer:'directions'},{binding:1,buffer:'output'}]],dispatch:[1,1,1],output:'output',outputBytes:80,completion:replay.completion};
  const text=JSON.stringify(fixture);
  for(const [name,data]of Object.entries(inputs))await writeFile(join(out,name+'.bin'),data,{flag:'wx'});
  await writeFile(join(out,'captured-solar.wgsl'),replay.source,{flag:'wx'});
  await writeFile(join(out,'uninstrumented-root.wgsl'),replay.originalFunction,{flag:'wx'});
  await writeFile(join(out,'fixture.json'),text,{flag:'wx'});
  const receipt={schema:1,instrumented:true,arm,scope:replay.scope,layout:replay.layout,reasons:replay.reasons,stepLimit:replay.stepLimit,
    storedSHA256:sha(stored),captureSHA256:sha(bytes),fixtureSHA256:sha(text),codeSHA256:sha(replay.code),
    capturedSourceSHA256:replay.capturedSourceSHA256,originalFunctionSHA256:replay.originalFunctionSHA256,
    inputSHA256:Object.fromEntries(Object.entries(inputs).map(([name,data])=>[name,sha(data)])),
    pixel:replay.header.pixel,captureMetadata:replay.header.metadata,armMetadata:replay.header.arms[arm]};
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [input,destination,arm='baseline',...extra]=process.argv.slice(2);
  if(!input||!destination||extra.length)throw Error('Usage: solar-witness-march-trace.mjs input.airsolar[.gz] NEW-outdir [baseline|candidate]');
  console.log(JSON.stringify(await stageSolarWitnessMarchTrace(input,destination,arm)));
}
