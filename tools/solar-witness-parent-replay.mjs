import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import vm from 'node:vm';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildSolarWitnessBodyReplay,stageSolarWitnessReplay} from './solar-witness-body-replay.mjs';

/** New authenticated failure diagnostic, not a repeat of old Expand cost tests.
 * One original chain, original grazing/positive/core/pole guards and padding.
 * No clones, blend rewrite, increased cap, tolerance change or host activation.
 */
export async function buildSolarWitnessParentReplay(decoded){
  const replay=await buildSolarWitnessBodyReplay(decoded,'baseline');
  const context={window:{}};vm.createContext(context);
  for(const file of ['wgsl-module-selector.js','ray-relief-directional.js'])
    vm.runInContext(await readFile(new URL('../shaders/webgpu/'+file,import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector;
  const filename='specular-solar-lighting.wgsl';
  const manifest={entryPoint:'specularMain',recordType:'SpecularCompactPixel',primaryWater:false};
  const derived=context.window.EngineReliefDirectionalBuilder.applySolarParentERPDirectionalGraph(
    {manifest,files:{[filename]:replay.source}},selector.functionRange).files[filename];
  const entry='@compute @workgroup_size(32)\n'+selector.functionRange(replay.code,replay.entryPoint).text;
  const bindings=`
@group(3) @binding(0) var<storage,read> solarWitnessDirections:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> solarWitnessOutput:array<vec4f>;
`;
  let code=selector.selectStageModuleSource(derived+bindings+entry,replay.entryPoint);
  // Prune only unused declarations; reject any actually accessed missing input.
  const masked=selector.maskStageComments(code),declarations=[...masked.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+([A-Za-z_]\w*)\s*:[^;]+;/g)];
  let uses=masked;
  for(const d of [...declarations].reverse())uses=uses.slice(0,d.index)+uses.slice(d.index+d[0].length);
  for(const d of [...declarations].reverse())if(!new RegExp('\\b'+d[3]+'\\b').test(uses))code=code.slice(0,d.index)+code.slice(d.index+d[0].length);
  const actual=[...selector.maskStageComments(code).matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m=>m[1]+':'+m[2]).sort();
  if(JSON.stringify(actual)!==JSON.stringify(['0:0','0:16','0:18','3:0','3:1']))throw Error('Parent replay unsupported resources');
  return {...replay,code,derivedSource:derived,variant:'positive-grazing-v3-parent-only',
    scope:'Tools-only narrow shared parent directional bound at retained failed SKY ray: body + atmosphere integral only. Not full sky, cost/FPS, geometry certificate or default admission.'};
}

export async function stageSolarWitnessParentReplay(input,destination){
  const stored=await readFile(resolve(input));if(stored.length>73*1024*1024)throw RangeError('Stored witness budget');
  const bytes=new Uint8Array(input.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:73*1024*1024}):stored);
  const replay=await buildSolarWitnessParentReplay(await unpackSolarWitness(bytes));
  return stageSolarWitnessReplay(replay,bytes,destination);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [input,destination,...extra]=process.argv.slice(2);
  if(!input||!destination||extra.length)throw Error('Usage: solar-witness-parent-replay.mjs capture.airsolar[.gz] NEW-directory');
  console.log(JSON.stringify(await stageSolarWitnessParentReplay(input,destination)));
}
