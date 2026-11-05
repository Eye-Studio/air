import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {analyzeDx12CompilePhases} from './analyze-dx12-compile-phases.mjs';
const nested=['dxc-compile-api','dxc-validate-api'];
export function analyzeDxcInternals(input){
  if(typeof input?.onLog!=='string'||input.onLog.length>16*1024*1024)throw Error('Bounded nested log required');
  const events=[],outerLines=[];
  for(const line of input.onLog.split(/\r?\n/)){
    const record=line.trimStart().startsWith('{')?JSON.parse(line):null;
    if(record&&'airDx12CompilePhase'in record)events.push(record);
    if(!record||!nested.includes(record.phase)||!('airDx12CompilePhase'in record))outerLines.push(line);
  }
  const order=['hlsl-lowering','hlsl-lowering','hlsl-compiler-dxc','dxc-compile-api','dxc-compile-api',
    'dxc-validate-api','dxc-validate-api','hlsl-compiler-dxc','driver-pipeline-state','driver-pipeline-state'];
  if(events.length!==order.length||events.some((event,index)=>event.phase!==order[index]))throw Error('Complete ordered nested phase inventory required');
  const outer=analyzeDx12CompilePhases({...input,onLog:outerLines.join('\n')});
  const milliseconds={};
  for(const phase of nested){
    const pair=events.filter(event=>event.phase===phase),[start,end]=pair;
    if(pair.length!==2||pair.some(event=>event.shader!=='specularSolarLighting'||event.airDx12CompilePhase!==1)
      ||start.state!=='started'||start.wallMs!==null||end.state!=='ready'||!Number.isFinite(end.wallMs)||end.wallMs<0)throw Error('Invalid nested API result');
    milliseconds[phase]=end.wallMs;
  }
  const innerTotal=Object.values(milliseconds).reduce((a,b)=>a+b,0),wrapper=outer.phaseMilliseconds['hlsl-compiler-dxc'];
  if(innerTotal>wrapper+0.1)throw Error('Nested API durations exceed compiler wrapper');
  const request=input.compilerRequest,source=input.hlslSource;
  if(typeof source!=='string'||!source||Buffer.byteLength(source)>4*1024*1024||request?.schema!==1||request.kind!=='dx12-hlsl-request'
    ||request.sourceBytes!==Buffer.byteLength(source)||!Array.isArray(request.arguments)||request.arguments.length>64
    ||request.arguments[0]!=='specularSolarLighting'||request.arguments.some(arg=>typeof arg!=='string'||!arg||Buffer.byteLength(arg)>4096))throw Error('Complete emitted HLSL/request required');
  const sourceSha256=createHash('sha256').update(source).digest('hex');
  if(sourceSha256!==input.hlslSourceSha256)throw Error('Emitted source hash differs');
  const args=request.arguments;
  const expected=['specularSolarLighting','-E',args[2],'-T',args[4],'-HV','2018','-no-warnings','-Ges','-Vd',
    ...(outer.policy.debugShaderCompilation?['-Zi','-Od']:[])];
  if(!isDeepStrictEqual(args,expected)||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(args[2])||!/^cs_6_[0-9]+$/.test(args[4]))throw Error('Compiler request does not match observed policy/explicit validation');
  return{...outer,scope:'Native nested COM API walls and exact emitted HLSL/request; not optimizer-only, Chrome, cold timing or speedup',
    nestedMilliseconds:milliseconds,otherCompilerWrapperMilliseconds:wrapper-innerTotal,
    hlslSourceSha256:sourceSha256,hlslSourceBytes:request.sourceBytes,compilerArguments:args};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const[input,output]=process.argv.slice(2);if(!output||process.argv.length!==4)throw Error('Usage: analyze-dxc-internals.mjs INPUT_JSON NEW_OUTPUT');
  const result=analyzeDxcInternals(JSON.parse(await readFile(input,'utf8')));
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
}
