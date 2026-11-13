import assert from 'node:assert/strict';
import { evaluateAerialRgbCost } from './aerial-rgb-cost-evidence.mjs';

/** Different selection protocol from the all-horizon-benefit volume trial.
 * Reuses the original RGB whole-frame/pair/drift/allocation gates unchanged.
 * Raw source provenance and fresh image/HDR acceptance remain separate.
 */
export function evaluateFullBodyAerialCost(report) {
  assert.notEqual(report?.completionPhaseDiagnostic,true,'Instrumented completion timings are diagnostic, not cost qualification');
  const policy=report?.fullBodyCostPolicy;
  assert.equal(policy?.kind,'qa-full-body-cost-only','Explicit full-body policy receipt required');
  assert.equal(policy.defaultChanged,false);assert.equal(policy.qualityCertified,false);
  for(const key of ['considered','admitted','rejected'])
    assert.ok(Number.isSafeInteger(policy[key])&&policy[key]>0,'Positive safe policy counter: '+key);
  assert.equal(policy.admitted+policy.rejected,policy.considered,'Balanced policy counters');
  const normalized=structuredClone(report);
  let activeFrames=0,inactiveFrames=0;
  for(const cohort of normalized.cohorts)for(const state of cohort.states)for(const frame of state.frames) {
    const selection=frame.aerial.selection,passes=frame.gpu.gpuPassMs;
    if(cohort.enabled) {
      assert.equal(selection?.requested,true,'Candidate must request optional transport');
      const coverage=selection.coverage;
      if(coverage!==null) {
        assert.ok(coverage&&Number.isFinite(coverage.fraction)&&coverage.fraction>=0&&coverage.fraction<=1,
          'Candidate coverage must be explicit or null for rejected eligibility');
        assert.equal(coverage.totalCells,64);
        assert.ok(Number.isInteger(coverage.includedCells)&&coverage.includedCells>=0&&coverage.includedCells<=64);
        assert.equal(coverage.fraction,coverage.includedCells/64,'Coverage fraction/count agreement');
      }
      const shouldActivate=coverage!==null&&coverage.fraction===1;
      assert.equal(selection.active,shouldActivate,'Actual activation must match full-body cost selection');
      if(selection.active)assert.equal(coverage.includedCells,64);
    }
    // Initial canonical null selection is authenticated by the shared evaluator.
    const active=selection?.active===true;
    if(active)activeFrames++;else inactiveFrames++;
    for(const suffix of ['demand','produce','resolve']) {
      const name='aerial-volume-'+suffix;
      assert.equal(Object.hasOwn(passes,name),active,'Actual volume pass presence: '+name);
      if(active)assert.ok(Number.isFinite(passes[name])&&passes[name]>=0,'Finite actual volume timing');
    }
    assert.equal(Object.hasOwn(passes,'pro-atmosphere'),!active,'Canonical atmosphere for every inactive frame');
    if(!active)assert.ok(Number.isFinite(passes['pro-atmosphere'])&&passes['pro-atmosphere']>=0);
    for(const suffix of ['produce','resolve']) {
      const old='aerial-field-'+suffix,name='aerial-volume-'+suffix;
      assert.equal(Object.hasOwn(passes,old),false,'No legacy field work in demand-volume policy trial');
      if(active){passes[old]=passes[name];delete passes[name];}
    }
  }
  const result=evaluateAerialRgbCost(normalized);
  return {costAccepted:result.accepted,result,qualityAccepted:false,runtimeAccepted:false,
    policy:{...policy},activeFrames,inactiveFrames,
    scope:'Full-body cost-selection diagnostic only. Shared original RGB safety/ground-benefit gates; not the older all-horizon-benefit protocol. No quality, source provenance, runtime or FPS acceptance.'};
}
