import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSpecularStageProbes } from '../tools/compare-specular-stage-probes.mjs';

function fixture() {
  const a={capture:'one.airspc',expectedOutputSha256:'c'.repeat(64),actualOutputSha256:'a'.repeat(64),backend:'Vulkan',diagnosticPassBoundaries:true,
    stageProbeWordLayout:[{path:'leaf.color.x',kind:'Float'},null],stageProbes:[
      {pointIndex:0,x:2,y:3,stageIndex:0,stageId:'prepare',tileIndex:0,words:[0,1]},
      {pointIndex:0,x:2,y:3,stageIndex:1,stageId:'solar',tileIndex:0,words:[0x3f800000,1]}]};
  const b=structuredClone(a); b.actualOutputSha256='b'.repeat(64);b.backend='Dx12';b.stageProbes[0].words[1]=2;b.stageProbes[1].words[0]=0x40000000;
  return [a,b,{capture:a.capture,expectedOutputSha256:a.expectedOutputSha256,actualOutputSha256:a.actualOutputSha256,backend:a.backend},
    {capture:a.capture,expectedOutputSha256:b.expectedOutputSha256,actualOutputSha256:b.actualOutputSha256,backend:b.backend},
    {schemaVersion:1,kind:'specular-stage-probe-plan',recordStride:8,points:[{x:2,y:3}],stageIds:['prepare','solar'],
      copies:[{pointIndex:0,stageIndex:0,tileIndex:0,byteLength:8},{pointIndex:0,stageIndex:1,tileIndex:0,byteLength:8}]}];
}
test('first differing semantic stage excludes padding but retains raw padding differences',()=>{
  const args=fixture(),before=structuredClone(args),result=compareSpecularStageProbes(...args);
  assert.deepEqual(args,before);assert.equal(result.referenceOutputsPreserved,true);
  assert.equal(result.points[0].firstDivergentStage,'solar');
  assert.equal(result.points[0].stages[0].paddingWords,1);
  assert.equal(result.points[0].stages[1].fields[0].a,1);assert.equal(result.points[0].stages[1].fields[0].b,2);
});
test('changed output, ABI, identity, duplicate, partial or invalid words reject',()=>{
  for (const mutate of [a=>a[1].actualOutputSha256='changed',a=>a[1].stageProbeWordLayout[0].path='wrong',
    a=>a[1].stageProbes[0].x=10,a=>{for(const r of [a[0],a[1]])r.stageProbes[1]=structuredClone(r.stageProbes[0]);},
    a=>a[0].stageProbes[0].words.pop(),a=>a[0].stageProbes[0].words[0]=-1,
    a=>{a[0].stageProbes.pop();a[1].stageProbes.pop();},a=>a[4].points[0].x=10,
    a=>a[2].backend='Dx12',a=>{for(const r of a.slice(0,4))delete r.expectedOutputSha256;},
    a=>{for(const r of a.slice(0,4))delete r.capture;}]) {
    const args=fixture();mutate(args);assert.throws(()=>compareSpecularStageProbes(...args));
  }
});
