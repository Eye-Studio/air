import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readLocalShadowNsight} from '../tools/local-shadow-nsight-evidence.mjs';
function capture(){
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-nsight-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'c0868bb05924f1eedacd720fab44fef6473d079e9fe9d8fcb3a0b10e7f313b56');
  const files=new Map(Object.entries(e.archive.cases.nsight.files).map(([name,ref])=>[name,e.blob(ref)]));
  return{files,read:async name=>{assert.ok(files.has(name),name);return files.get(name);}};
}
test('actual Nsight target has both six-record roles, pinned loaded PIX, explicit metric units and no FPS acceptance',async()=>{
  const c=capture(),r=await readLocalShadowNsight(c.read);
  assert.equal(r.performanceAccepted,false);assert.equal(r.regimeRecords,108);assert.equal(r.eventRecords,108);
  assert.equal(r.roles.reference.records,6);assert.equal(r.roles.candidate.records,6);
  assert.equal(r.roles.reference.metrics.l1texScoreboard.unweightedMean,5.737486666666666);
  assert.equal(r.roles.candidate.metrics.l1texScoreboard.unweightedMean,6.069853333333334);
  assert.match(r.units,/not percent\/time share/);assert.match(r.targetCompletion,/no final RHI/);
});
test('missing actual owner ranges or changed loaded runtime cannot qualify this trace',async()=>{
  for(const what of ['runtime','range']){
    const c=capture();
    if(what==='runtime'){
      const g=JSON.parse(c.files.get('guard.json'));g.targetModules[0].sha256='0'.repeat(64);
      c.files.set('guard.json',Buffer.from(JSON.stringify(g)));
    }else{
      const name='trace/BASE_UNLOCKED/D3DPERF_EVENTS.xls';
      c.files.set(name,Buffer.from(c.files.get(name).toString().replace('AirLocalProfile/candidate/specular-tiled-light-transport','wrong-owner')));
    }
    await assert.rejects(readLocalShadowNsight(c.read));
  }
});
