const view=['reference','rocket-view-sweep-20261111','77463a9be'];
const modes=new Map([
  [undefined,['rocket-paired-query-20261111',[
    ['reference','rocket-expanded-reference-20261111','77463a9be'],
    ['corrected','rocket-expanded-paired-candidate-20261111','a68268ff4'],
    ['noOpElision','rocket-noop-body-paired-20261111','4352b60ba'],
  ]]],
  ['--view-sweep',['rocket-view-sweep-20261111',[view]]],
  ['--terrain-counters',['rocket-terrain-counters-20261111',[view,['instrumented','rocket-terrain-counters-20261111','a6a4c2c6e']]]],
  ['--primary-parent',['rocket-primary-parent-paired-20261111',[view,['paired','rocket-primary-parent-paired-20261111','0fe1cc2d2']]]],
  ['--primary-root-audit',['rocket-primary-root-audit-20261111',[
    ['initial','rocket-primary-root-audit-owned-20261111','0fe1cc2d2'],['reference','rocket-primary-root-reference-20261111','0fe1cc2d2'],
  ]]],
  ['--root-continuation',['relief-root-continuation-20261111',[
    ['layoutFailure','relief-root-continuation-20261111',null],
    ['firstBitFailure','relief-root-continuation-bound-20261111','ab2e71484'],
    ['complete','relief-root-continuation-complete-evidence-20261111','ab2e71484'],
    ['residual','relief-root-continuation-residual-20261111','ab2e71484'],
  ]]],
  ['--root-residual',['relief-root-residual-authenticated-20261111',[
    ['authenticated','relief-root-continuation-residual-authenticated-20261111','ab2e71484'],
  ]]],
  ['--root-context',['relief-root-context-20261111',[
    ['context','relief-root-context-20261111','ab2e71484'],['seedContext','relief-root-seed-context-20261111','ab2e71484'],
    ['seeded','relief-root-seeded-continuation-20261111','ab2e71484'],
  ]]],
  ['--root-retry',['relief-root-retry-20261111',[
    ['firstStepFailure','relief-root-retry-boundary-20261111','ab2e71484'],['boundary','relief-root-retry-search-20261111','ab2e71484'],
  ]]],
  ['--primary-tail',['relief-primary-tail-rhi-20261111',[
    ['selectorFailure','relief-primary-tail-rhi-20261111','ab2e71484'],['integrated','relief-primary-tail-rhi-bound-20261111','ab2e71484'],
    ['reference','relief-primary-tail-rhi-reference-20261111','ab2e71484'],
  ]]],
  ['--primary-tail-single',['relief-primary-tail-single-20261111',[
    ['optimized','relief-primary-tail-rhi-single-prepare-20261111','ab2e71484'],
  ]]],
  ['--primary-tail-diagnostics',['relief-primary-tail-diagnostics-20261111',[
    ['timings','relief-primary-tail-timings-20261111','ab2e71484'],
    ['camera','relief-primary-camera-advance-20261111','ab2e71484'],
    ['rounds','relief-primary-round-control-20261111','ab2e71484'],
  ]]],
]);
const configurations=new Map([...modes].map(([key,[directory,runs]])=>[key,Object.freeze({directory,
  runs:Object.freeze(runs.map(run=>Object.freeze([...run]))),
  reason:key===undefined?'Both paired candidates fail a full-frame P95 gate; browser 3 FPS unresolved'
    :'Attribution/candidate qualification only; browser 3 FPS unresolved',
})]));
export function getRocketEvidenceMode(mode){
  if(!configurations.has(mode))throw Error('Unknown Rocket evidence mode');
  return configurations.get(mode);
}
