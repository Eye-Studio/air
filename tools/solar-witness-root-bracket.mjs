import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import vm from 'node:vm';
import {buildSolarWitnessBodyReplay} from './solar-witness-body-replay.mjs';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';

const ENTRY='solarWitnessRootBracketMain',LIMIT=72*1024*1024,MARKER=1150959616;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const literal=n=>/[.eE]/.test(String(n))?String(n):String(n)+'.0';
function range(lo,hi){
  if(typeof lo!=='number'||typeof hi!=='number'||!Number.isFinite(lo)||!Number.isFinite(hi)
    ||!(lo>=0&&lo<hi&&hi<=1e12))throw RangeError('Bracket requires finite 0 <= lo < hi <= 1e12');
  const a=Math.fround(lo),b=Math.fround(hi);
  if(!(a>=0&&a<b&&Number.isFinite(b)))throw RangeError('Bracket collapses at f32 precision');
  return Object.freeze({requested:Object.freeze([lo,hi]),encoded:Object.freeze([a,b])});
}
function resourceClosure(selector,source){
  let code=selector.selectStageModuleSource(source,ENTRY);
  const masked=selector.maskStageComments(code);
  const declarations=[...masked.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+([A-Za-z_]\w*)\s*:[^;]+;/g)];
  let uses=masked;
  for(const m of [...declarations].reverse())uses=uses.slice(0,m.index)+uses.slice(m.index+m[0].length);
  for(const m of [...declarations].reverse())if(!new RegExp('\\b'+m[3]+'\\b').test(uses))code=code.slice(0,m.index)+code.slice(m.index+m[0].length);
  const bindings=[...selector.maskStageComments(code).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m=>m[1]+':'+m[2]).sort();
  if(JSON.stringify(bindings)!==JSON.stringify(['0:0','0:16','0:18','3:0','3:1']))throw Error('Bracket needs unsupported/missing resources');
  return code;
}

/** Positive-to-negative samples plus guarded refinement, NOT nearest-root or
 * continuous GPU-f32 existence proof. Neither arm's root is declared correct.
 * All production functions are retained verbatim from the validated capture.
 */
export async function buildSolarWitnessRootBracket(decoded,{arm='baseline',lo,hi}={}){
  const bracket=range(lo,hi);
  // Reuse exact capture/source/eligible-SKY validation and before-await ownership.
  const replay=await buildSolarWitnessBodyReplay(decoded,arm);
  const context={window:{}};vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector,source=replay.source;
  if(new RegExp('\\b'+ENTRY+'\\b').test(selector.maskStageComments(source)))throw Error('Bracket entry collision');
  for(const name of ['globalReliefField','globalReliefEnabled','intersectTerrainPatch','terrainExplicitRayMinT'])selector.functionRange(source,name);
  const body=arm==='candidate'?'solarSkyBody_intersectGravityBody':'intersectGravityBody';
  const entry=`
@group(3) @binding(0) var<storage,read> solarBracketDirections:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> solarBracketOutput:array<vec4f>;
@compute @workgroup_size(32)
fn ${ENTRY}(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&solarBracketDirections)){return;}
 let rd=solarBracketDirections[id.x].xyz;
 let ro=uCamPos()+normalize(uCamPos()-uBodyCenter())*SURFACE_RAY_BIAS;
 let lo:f32=${literal(bracket.encoded[0])};let hi:f32=${literal(bracket.encoded[1])};
 let flo=globalReliefField(ro+rd*lo);let fhi=globalReliefField(ro+rd*hi);
 let valid=flo>0.0 && fhi<0.0;
 var refined=bitcast<f32>(0x7fc00000u);var residual=refined;
 if(valid){
   var a=lo;var b=hi;
   for(var i=0;i<24;i++){
     let m=(a+b)*0.5;
     if(globalReliefField(ro+rd*m)>0.0){a=m;}else{b=m;}
   }
   refined=(a+b)*0.5;residual=globalReliefField(ro+rd*refined);
 }
 let bodyHit=${body}(ro,rd);
 let terrainHit=intersectTerrainPatch(ro,rd,terrainExplicitRayMinT(ro),1e12).x;
 solarBracketOutput[id.x*3u]=vec4f(flo,fhi,refined,residual);
 solarBracketOutput[id.x*3u+1u]=vec4f(bodyHit,terrainHit,select(0.0,1.0,globalReliefEnabled()),select(0.0,1.0,valid));
 solarBracketOutput[id.x*3u+2u]=vec4f(lo,hi,0.0,1234.0);
}`;
  const code=resourceClosure(selector,source+entry);
  return {...replay,code,entryPoint:ENTRY,outputBytes:48,completion:{strideWords:12,offsetWords:11,value:MARKER},bracket,
    scope:'Captured eligible SKY field endpoint signs + guarded 24-step refinement and independent body/explicit-terrain distances. Existence-bracket diagnostic ONLY, not first/nearest-root proof, continuous GPU-f32 certification, image acceptance, cost or FPS.'};
}

export function analyzeSolarWitnessRootBracket(report,{lo,hi}={}){
  const expected=range(lo,hi);
  if(report?.status!=='PASS'||!Array.isArray(report.errors)||report.errors.length||report.completionRecords!==1
    ||!Array.isArray(report.words)||report.words.length!==12
    ||!report.words.every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff)||report.words[11]!==MARKER)throw Error('Bracket report completion/errors/words');
  const bytes=new ArrayBuffer(48),view=new DataView(bytes);
  report.words.forEach((word,i)=>view.setUint32(i*4,word,true));
  const f=Array.from({length:12},(_,i)=>view.getFloat32(i*4,true));
  if(f[8]!==expected.encoded[0]||f[9]!==expected.encoded[1]||report.words[10]!==0)throw Error('Bracket report range/reserved mismatch');
  const scope='Endpoint sign/refinement diagnostic, not nearest-root, continuous GPU-f32 proof, quality acceptance or FPS';
  if(f[7]===0)return {status:'REJECT',reason:'no-positive-negative-bracket',scope};
  if(f[7]!==1||f[6]!==1||!f.every(Number.isFinite)||!(f[0]>0&&f[1]<0&&f[2]>=f[8]&&f[2]<=f[9])){
    return {status:'REJECT',reason:'invalid/nonfinite-or-disabled-bracket',scope};
  }
  return {status:'BRACKET',flo:f[0],fhi:f[1],refinedDistance:f[2],fieldAtRefined:f[3],
    bodyDistance:f[4],terrainDistance:f[5],range:expected.encoded,scope};
}

export async function stageSolarWitnessRootBracket(input,destination,options){
  const stored=await readFile(resolve(input));if(stored.length>LIMIT+256*1024+12)throw RangeError('Stored capture budget');
  const bytes=new Uint8Array(input.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:LIMIT+256*1024+12}):stored);
  const replay=await buildSolarWitnessRootBracket(await unpackSolarWitness(bytes),options);
  const out=resolve(destination);await mkdir(out);
  const inputs={uniform:replay.uniforms,terrain:replay.terrain,relief:replay.relief,directions:replay.directions};
  const fixture={schema:1,entryPoint:replay.entryPoint,code:replay.code,
    buffers:Object.keys(inputs).map(id=>({id,path:id+'.bin',kind:id==='uniform'?'uniform':'storage'})).concat({id:'output',size:48,kind:'storage'}),
    groups:[[{binding:0,buffer:'uniform'},{binding:16,buffer:'terrain'},{binding:18,buffer:'relief'}],[],[],
      [{binding:0,buffer:'directions'},{binding:1,buffer:'output'}]],dispatch:[1,1,1],output:'output',outputBytes:48,completion:replay.completion};
  const text=JSON.stringify(fixture);
  for(const [name,data]of Object.entries(inputs))await writeFile(join(out,name+'.bin'),data,{flag:'wx'});
  await writeFile(join(out,'captured-solar.wgsl'),replay.source,{flag:'wx'});
  await writeFile(join(out,'record.bin'),replay.record,{flag:'wx'});
  await writeFile(join(out,'fixture.json'),text,{flag:'wx'});
  const receipt={schema:1,scope:replay.scope,arm:replay.arm,bracket:replay.bracket,count:1,storedSHA256:sha(stored),captureSHA256:sha(bytes),
    fixtureSHA256:sha(text),codeSHA256:sha(replay.code),sourceSHA256:sha(replay.source),recordSHA256:sha(replay.record),
    inputSHA256:Object.fromEntries(Object.entries(inputs).map(([name,data])=>[name,sha(data)])),
    pixel:replay.header.pixel,captureMetadata:replay.header.metadata,armMetadata:replay.header.arms[replay.arm]};
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [input,destination,lo,hi,arm='baseline',...extra]=process.argv.slice(2);
  if(!input||!destination||lo===undefined||hi===undefined||!lo.trim()||!hi.trim()||extra.length)throw Error('Usage: solar-witness-root-bracket.mjs input.airsolar[.gz] NEW-outdir lo hi [baseline|candidate]');
  console.log(JSON.stringify(await stageSolarWitnessRootBracket(input,destination,{arm,lo:Number(lo),hi:Number(hi)})));
}
