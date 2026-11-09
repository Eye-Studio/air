import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPointSkyControllerProgram} from '../tools/point-sky-controller-gpu.mjs';
import {createResidentFirstBodyWGSL} from '../tools/research/resident-first-body.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';

const p=await buildPointSkyControllerProgram();
test('resident-first reorders each exact resident query once and preserves all fallback winner code',()=>{
  const candidate=createResidentFirstBodyWGSL(p),terrain='  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);\n';
  for(const name of ['intersectGravityBodyHit','intersectGravityBodyDistanceHit']){
    const old=p.selector.functionRange(p.canonical,name).text,next=p.selector.functionRange(candidate,name).text;
    assert.equal(next.split(terrain).length,2);
    assert.ok(next.indexOf(terrain)<next.indexOf('globalReliefEnabled()'));
    const branch='\n  if (terrain.x > terrainMinT && residentPrefixBodyCovered(ro,rd,terrain.x)) {\n    out.t=terrain.x;out.isTerrain=1.0;out.normal=terrain.yzw;return out;\n  }\n';
    assert.equal(next.replace(terrain+branch,'').replace('  var bestT = sphereT;',terrain+'  var bestT = sphereT;'),old);
  }
  assert.match(candidate,/terrainPatchPayloadOkAt\(base\)/);assert.match(candidate,/terrainAtlasPatchBase\(p\)/);
});

test('resident-first candidate retains ten-stage graph and exact root reuse, and rejects canonical drift',()=>{
  const candidate=createResidentFirstBodyWGSL(p);
  const graph=buildIndirectSkyContinuation({canonical:candidate,selector:p.selector,bodyRadius:6371000,
    sceneLayout:{entries:p.contracts.sceneLayout},indirectLayout:{entries:p.contracts.layouts.indirect},fieldLayout:{entries:[
      {binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},{binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]}});
  assert.equal(graph.stages.length,10);assert.deepEqual(graph.manifest.rootPipelineReuse,['hitRoot','viewRoot','sunRoot']);
  assert.match(graph.stages.find(s=>s.id==='traceLane').code,/residentPrefixCertificate/);
  assert.match(graph.stages.find(s=>s.id==='viewRoot').code,/residentPrefixCertificate/);
  for(const canonical of [candidate,p.canonical.replaceAll('globalReliefEnabled()','changedReliefEnabled()'),p.canonical.replace('intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12)','intersectTerrainPatch(ro, rd, terrainMinT, 99.0)')])
    assert.throws(()=>createResidentFirstBodyWGSL({...p,canonical}));
});
