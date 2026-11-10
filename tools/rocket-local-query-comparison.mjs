import assert from 'node:assert/strict';
import {verifyRocketRhiEvidence} from './rocket-rhi-evidence.mjs';

/** Compare the complete RHI output, including nonzero local light and its removal. */
export function compareRocketLocalQueryFrames(reference,candidate){
  const baseline=verifyRocketRhiEvidence(reference.evidence,reference.images);
  const tested=verifyRocketRhiEvidence(candidate.evidence,candidate.images);
  assert.equal(reference.settings.localShadowQueries,false);
  assert.equal(candidate.settings.localShadowQueries,true);
  assert.equal(reference.settings.headlamp,true);assert.equal(candidate.settings.headlamp,true);
  assert.doesNotMatch(reference.stdout,/ready directShadow/);
  for(const stage of ['Prepare','Body','Character','Reduce'])
    assert.match(candidate.stdout,new RegExp('ready directShadow'+stage+' '),'Actual query pipeline must compile');
  const normalize=s=>({...s,localShadowQueries:false});
  assert.deepEqual(normalize(reference.settings),normalize(candidate.settings),'Only the query organization may differ');
  assert.deepEqual(reference.fixture,candidate.fixture,'Actual camera/data request identity');
  assert.ok(reference.relief.equals(candidate.relief),'Actual resident detailed field must be identical');
  // Paired cohorts recreate renderer owners; repeated identical loads do not
  // change input identity. Different bytes for the same path remain distinct.
  const assets=s=>[...new Set(s.evidence.report.assets.map(x=>JSON.stringify(x)))].sort();
  assert.deepEqual(assets(reference),assets(candidate),'Same actual image/mesh inputs');
  for(const name of ['rigid-on','rigid-off','light-off'])
    assert.ok(reference.images[name].equals(candidate.images[name]),'Full display mismatch: '+name);
  if(reference.settings.lightTransitions||candidate.settings.lightTransitions){
    assert.equal(reference.settings.lightTransitions,true);assert.equal(candidate.settings.lightTransitions,true);
    assert.deepEqual(reference.transitions,candidate.transitions,'Same nonzero line-light sequence');
    assert.deepEqual(reference.transitions.cases.slice(0,7),[[8,0,25],[0,0,0],[4,0,25],[8,3,25],[0,3,25],[4,1,25],[8,0,25]]);
    assert.ok([7,10].includes(reference.transitions.cases.length));
    if(reference.transitions.cases.length===10)assert.deepEqual(reference.transitions.cases.slice(7),[[4,2,0],[4,2.5,0],[4,2.75,0]]);
    for(let i=0;i<reference.transitions.cases.length;i++)assert.ok(reference.images['transition-'+i].equals(candidate.images['transition-'+i]),'Transition '+i);
    assert.ok(reference.images['transition-0'].equals(reference.images['transition-6']),'Canonical repeated-state stability');
    assert.ok(!reference.images['rigid-on'].equals(reference.images['transition-2']),'Real nonzero line-light witness');
    if(candidate.images['idle-final'])assert.ok(reference.images['light-off'].equals(candidate.images['idle-final']),'Idle output identity');
  }
  const on=reference.images['rigid-on'],off=reference.images['light-off'];
  let lightChangedPixels=0;
  for(let i=0;i<on.length;i+=4)if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])lightChangedPixels++;
  assert.ok(lightChangedPixels>100,'The test must exercise real local light transport');
  return {passed:true,baseline,tested,lightChangedPixels,
    threeSampleCoverage:reference.transitions?.cases.length===10,
    performanceWithinFivePercent:tested.gpu.medianMs<=baseline.gpu.medianMs*1.05&&tested.gpu.p95Ms<=baseline.gpu.p95Ms*1.05,
    fullFrameMedianRatio:tested.gpu.medianMs/baseline.gpu.medianMs,
    fullFrameP95Ratio:tested.gpu.p95Ms/baseline.gpu.p95Ms,
    limits:'Sequential actual headless RHI cohorts; not controlled cold-cache compilation, browser FPS or all-scene acceptance.'};
}
