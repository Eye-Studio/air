import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzePlanetMeshWorkerReport as analyze} from '../tools/planet-mesh-worker-fixture.mjs';
function sample(){
  const fixture={sourceSha256:'a'.repeat(64),generation:'b'.repeat(64),cases:['near','far'].map((name,i)=>({name,
    positions:{sha256:String(i+1).repeat(64)},indices:{sha256:String(i+3).repeat(64)},vertices:100+i,triangles:50+i,positionErrorMeters:.1}))};
  const report={status:'PASS',errors:[],sourceSha256:fixture.sourceSha256,generation:fixture.generation,workerCreations:1,
    startedObsolete:true,noStaleReadyAfterReplacement:true,nearNotReturnedForFar:true,beforeDisposal:'ready',afterDisposal:'closed',
    workerReplies:[1,2,3].map(id=>({id,generation:fixture.generation+(id===1?'-obsolete':''),error:null})),
    cases:fixture.cases.map(c=>({name:c.name,positionsSha256:c.positions.sha256,indicesSha256:c.indices.sha256,
      vertices:c.vertices,triangles:c.triangles,positionErrorMeters:.09}))};
  return {fixture,report};
}
test('worker analyzer requires exact source, executed stale job, current mesh bytes and closure',()=>{
  const {report,fixture}=sample();assert.equal(analyze(report,fixture).status,'PASS');
  for(const mutate of [r=>r.status='RUNNING',r=>delete r.errors,r=>r.errors.push('GPU error'),r=>r.sourceSha256='bad',
    r=>r.generation='old',r=>r.workerCreations=2,r=>r.workerReplies.pop(),r=>r.workerReplies[0].generation=r.generation,
    r=>r.workerReplies[1].id=1,r=>r.workerReplies[2].error='failed',r=>r.startedObsolete=false,
    r=>r.noStaleReadyAfterReplacement=false,r=>r.nearNotReturnedForFar=false,r=>r.afterDisposal='ready',
    r=>r.cases[0].positionsSha256='bad',r=>r.cases[1].indicesSha256='bad',r=>r.cases[0].vertices++,
    r=>r.cases[1].triangles++,r=>r.cases[0].positionErrorMeters=NaN,r=>r.cases[0].positionErrorMeters=.11,
    r=>r.cases.pop(),r=>r.cases.reverse()]){
    const changed=structuredClone(report);mutate(changed);assert.throws(()=>analyze(changed,fixture));
  }
});
