import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readLocalShadowPipelineEvidence} from '../tools/local-shadow-pipeline-evidence.mjs';
function capture(){
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-pipeline-nsight-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'b7424e96fbaaf53026ca09b81018d9fcb720ff51b4a32b78375e8fec48b806e2');
  const files=new Map(Object.entries(e.archive.cases.pipelines.files).map(([name,ref])=>[name,e.blob(ref)]));
  return{files,read:async name=>{assert.ok(files.has(name),name);return files.get(name);}};
}
test('nested hardware ranges map actual pipelines to all five Specular source stages',async()=>{
  const c=capture(),r=await readLocalShadowPipelineEvidence(c.read);
  assert.equal(r.performanceAccepted,false);assert.equal(r.parent.regimeRecords,648);
  assert.equal(r.roles.reference.local.id,'p12');assert.equal(r.roles.candidate.local.id,'p23');
  assert.equal(r.roles.reference.expand.id,r.roles.candidate.expand.id);
  assert.notEqual(r.roles.reference.expand.l1texScoreboardUnweightedMean,r.roles.candidate.expand.l1texScoreboardUnweightedMean);
  for(const role of ['reference','candidate'])for(const stage of ['prepare','expand','local','solar','compose'])
    assert.equal(r.roles[role][stage].records,24);
});
test('unknown actual source and event/counter ordering mutations reject attribution',async()=>{
  for(const kind of ['source','event']){
    const c=capture();
    if(kind==='source'){
      const name='probe/profile-pipelines.json',p=JSON.parse(c.files.get(name));p[0].sourceSha256='0'.repeat(64);
      c.files.set(name,Buffer.from(JSON.stringify(p)));
    }else{
      const name='trace/BASE_UNLOCKED/D3DPERF_EVENTS.xls';
      c.files.set(name,Buffer.from(c.files.get(name).toString().replace('AirLocalPipeline/reference/p12','AirLocalPipeline/reference/p23')));
    }
    await assert.rejects(readLocalShadowPipelineEvidence(c.read));
  }
});
