import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeDx12CompilePhases}from'../tools/analyze-dx12-compile-phases.mjs';
function fixture(){
 const reference={backend:'Dx12',adapter:'GPU',capture:'capture',actualOutputSha256:'a'.repeat(64),expectedOutputSha256:'b'.repeat(64),
  stageProbes:[{words:[1,2,3]}],stageProbeWordLayout:[{path:'leaf.color.x',kind:'Float'},null,null],diagnosticPassBoundaries:true,
  skyComponentDiagnostic:{component:'candidate',modifiedStage:'specularSolarLighting',shaderIdentity:{originalSha256:'c'.repeat(64),diagnosticSha256:'d'.repeat(64)}},repeat:0};
 const prefix=[{operation:'compiler-policy',note:'DXC (fixture)',legacyFallback:false,debugShaderCompilation:true,instanceFlags:'DEBUG'},
  {backend:'Dx12',adapter:'GPU',capture:'capture',mutateInput:false,omit:null,profileStages:false}];
 const events=['hlsl-lowering','hlsl-compiler-dxc','driver-pipeline-state'].flatMap((phase,index)=>[
  {airDx12CompilePhase:1,shader:'specularSolarLighting',phase,state:'started',wallMs:null},
  {airDx12CompilePhase:1,shader:'specularSolarLighting',phase,state:'ready',wallMs:[2,600,100][index]}]);
 const stringify=records=>records.map(r=>JSON.stringify(r)).join('\n');
 const reports=[structuredClone(reference),{...structuredClone(reference),repeat:1}];
 return{reference,offLog:stringify(prefix),onLog:stringify([...prefix,...events,{stage:'specularSolarLighting',compileWallMs:1000}]),offReports:structuredClone(reports),onReports:structuredClone(reports)};
}
test('exact phase inventory, disabled control and restored image/record identity',()=>{
 const input=fixture(),before=structuredClone(input),result=analyzeDx12CompilePhases(input);
 assert.deepEqual(input,before);assert.equal(result.outputsAndSemanticRecordsPreserved,true);
 assert.deepEqual(result.phaseMilliseconds,{'hlsl-lowering':2,'hlsl-compiler-dxc':600,'driver-pipeline-state':100});
 assert.equal(result.otherEnclosingMilliseconds,298);
});
test('missing/failed/duplicate phases, changed policy, outputs, records and repeat identities reject',()=>{
 for(const mutate of [x=>x.offLog=x.onLog,x=>x.onLog=x.onLog.split('\n').slice(0,-2).join('\n'),
  x=>x.onLog=x.onLog.replace('"state":"ready"','"state":"aborted"'),
  x=>x.onLog=x.onLog.replace('"wallMs":600','"wallMs":-1'),
  x=>x.onLog=x.onLog.replace('"legacyFallback":false','"legacyFallback":true'),
  x=>x.onLog=x.onLog.replace('"debugShaderCompilation":true','"debugShaderCompilation":false'),
  x=>x.onLog=x.onLog.replace('"compileWallMs":1000','"compileWallMs":1'),
  x=>x.onReports[1].repeat=0,x=>x.offReports.pop(),x=>x.onReports[0].actualOutputSha256='c'.repeat(64),
  x=>x.onReports[0].stageProbes[0].words[1]=10,x=>x.onReports[0].skyComponentDiagnostic.component='other',
  x=>delete x.reference.expectedOutputSha256,x=>x.onLog=x.onLog.replace('"adapter":"GPU"','"adapter":"other"'),
  x=>x.onLog=x.onLog.replace('"profileStages":false','"profileStages":true'),
  x=>{for(const r of[x.reference,...x.offReports,...x.onReports])delete r.skyComponentDiagnostic;},
  x=>{for(const r of[x.reference,...x.offReports,...x.onReports])delete r.stageProbeWordLayout;},
  x=>x.reference.skyComponentDiagnostic.shaderIdentity.originalSha256='missing']){
  const input=fixture();mutate(input);assert.throws(()=>analyzeDx12CompilePhases(input));
 }
});
