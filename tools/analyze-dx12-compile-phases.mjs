import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as same} from 'node:util';
const target='specularSolarLighting';
const phases=['hlsl-lowering','hlsl-compiler-dxc','driver-pipeline-state'];
function records(log){
  if(typeof log!=='string'||log.length>16*1024*1024)throw Error('Bounded compile log required');
  return log.split(/\r?\n/).filter(line=>line.trimStart().startsWith('{')).map(line=>JSON.parse(line));
}
export function analyzeDx12CompilePhases({offLog,onLog,reference,offReports,onReports}){
  const off=records(offLog),on=records(onLog);
  const events=on.filter(record=>'airDx12CompilePhase'in record);
  if(off.some(record=>'airDx12CompilePhase'in record)||events.length!==6)throw Error('Disabled control and complete selected phase inventory required');
  const policies=[];
  for(const log of [off,on]){
    const policy=log.filter(record=>record.operation==='compiler-policy');
    const owner=log.filter(record=>record.backend==='Dx12');
    if(policy.length!==1||policy[0].legacyFallback!==false||typeof policy[0].debugShaderCompilation!=='boolean'
      ||typeof policy[0].instanceFlags!=='string'||!policy[0].note?.startsWith('DXC (')
      ||owner.length!==1||owner[0].capture!==reference.capture||owner[0].adapter!==reference.adapter
      ||owner[0].mutateInput!==false||owner[0].omit!==null||owner[0].profileStages!==false)throw Error('Matching DXC policy and unmodified replay owner required');
    policies.push(policy[0]);
  }
  if(!same(policies[0],policies[1]))throw Error('Compiler policy changed across controls');
  const durations={};
  for(const[index,phase]of phases.entries()){
    const [start,end]=events.slice(index*2,index*2+2);
    if([start,end].some(event=>event.airDx12CompilePhase!==1||event.shader!==target||event.phase!==phase)
      ||start.state!=='started'||start.wallMs!==null||end.state!=='ready'
      ||!Number.isFinite(end.wallMs)||end.wallMs<0)throw Error('Invalid, failed or incomplete compile phase');
    durations[phase]=end.wallMs;
  }
  const layout=reference?.stageProbeWordLayout,identity=reference?.skyComponentDiagnostic?.shaderIdentity;
  if(reference?.backend!=='Dx12'||!/^[0-9a-f]{64}$/.test(reference.actualOutputSha256??'')
    ||!/^[0-9a-f]{64}$/.test(reference.expectedOutputSha256??'')||!Array.isArray(reference.stageProbes)||!reference.stageProbes.length
    ||reference.diagnosticPassBoundaries!==true||reference.skyComponentDiagnostic?.component!=='candidate'
    ||reference.skyComponentDiagnostic.modifiedStage!==target||!/^[0-9a-f]{64}$/.test(identity?.originalSha256??'')
    ||!/^[0-9a-f]{64}$/.test(identity?.diagnosticSha256??'')||identity.originalSha256===identity.diagnosticSha256
    ||!Array.isArray(layout)||!layout.length||layout.some(field=>field!==null&&(!field?.path||!['Float','Uint','Sint','Bool'].includes(field.kind)))
    ||reference.stageProbes.some(record=>!Array.isArray(record.words)||record.words.length!==layout.length
      ||record.words.some(word=>!Number.isInteger(word)||word<0||word>0xffffffff)))throw Error('Complete uninstrumented DX12 reference required');
  for(const reports of [offReports,onReports]){
    if(!Array.isArray(reports)||reports.length!==2)throw Error('Two restored reports required');
    for(const[index,report]of reports.entries()){
      if(report.repeat!==index||report.backend!==reference.backend||report.capture!==reference.capture
        ||report.adapter!==reference.adapter||report.actualOutputSha256!==reference.actualOutputSha256
        ||report.expectedOutputSha256!==reference.expectedOutputSha256||!same(report.stageProbes,reference.stageProbes)
        ||!same(report.stageProbeWordLayout,reference.stageProbeWordLayout)
        ||!same(report.skyComponentDiagnostic,reference.skyComponentDiagnostic))throw Error('Output, record or shader identity changed');
    }
  }
  const outer=on.filter(record=>record.stage===target&&'compileWallMs'in record);
  const sum=Object.values(durations).reduce((a,b)=>a+b,0);
  if(outer.length!==1||!Number.isFinite(outer[0].compileWallMs)||outer[0].compileWallMs<sum-0.1)throw Error('Invalid enclosing stage interval');
  return{scope:'Native Naga/DXC/D3D12 API walls; not Chrome Tint, a cold benchmark or a speedup',
    disabledControlSilent:true,outputsAndSemanticRecordsPreserved:true,policy:policies[0],
    phaseMilliseconds:durations,enclosingStageMilliseconds:outer[0].compileWallMs,
    otherEnclosingMilliseconds:outer[0].compileWallMs-sum,actualOutputSha256:reference.actualOutputSha256};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const[input,output]=process.argv.slice(2);if(!output||process.argv.length!==4)throw Error('Usage: analyze-dx12-compile-phases.mjs INPUT_JSON NEW_OUTPUT');
  const result=analyzeDx12CompilePhases(JSON.parse(await readFile(input,'utf8')));
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
}
