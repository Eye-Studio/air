import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {inlineSolarTerminal} from './candidates/solar-terminal-inline.mjs';
import {starHashSource} from './specular-star-hash-identity.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
export function analyzeSolarTerminalTrial(input) {
  const original = input.hashPlan?.skyOriginalSource;
  const baseline = starHashSource(input.hashPlan);
  const candidate = inlineSolarTerminal(baseline);
  if (input.plan?.solarOriginalSource !== original || input.plan.solarSourceCandidate !== candidate.code
      || !equal(input.proof, candidate.proof)) throw Error('Independently reconstructed source/proof required');
  const reference = input.reference;
  if (!reference?.stageProbes?.length || !reference.stageProbeWordLayout
      || !/^[0-9a-f]{64}$/.test(reference.actualOutputSha256 ?? '')) throw Error('Complete prior output/records required');
  const walls = {}, phases = {}, policies = [];
  for (const mode of ['baseline', 'inline']) {
    const arm = input[mode];
    if (typeof arm?.log !== 'string' || arm.log.length > 1024 * 1024
        || !Array.isArray(arm.reports) || arm.reports.length !== 2) throw Error('Bounded log and two restored reports required');
    const records = arm.log.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    const policy = records.filter(r => r.operation === 'compiler-policy');
    const owner = records.filter(r => 'adapter' in r);
    if (policy.length !== 1 || policy[0].legacyFallback !== false || !policy[0].debugShaderCompilation
        || owner.length !== 1 || owner[0].backend !== 'Dx12' || owner[0].omit !== null
        || owner[0].mutateInput !== false || owner[0].profileStages !== false) throw Error('Unchanged DXC debug policy/owner required');
    policies.push({policy:policy[0], owner:owner[0]});
    const compile = records.filter(r => r.stage === 'specularSolarLighting');
    if (compile.length !== 1 || !Number.isFinite(compile[0].compileWallMs) || compile[0].compileWallMs <= 0) throw Error('One enclosing compile interval required');
    walls[mode] = compile[0].compileWallMs;
    const order = ['hlsl-lowering','hlsl-compiler-dxc','dxc-compile-api','dxc-validate-api','driver-pipeline-state'];
    const events = records.filter(r => 'airDx12CompilePhase' in r);
    const expected = ['hlsl-lowering:started','hlsl-lowering:ready','hlsl-compiler-dxc:started',
      'dxc-compile-api:started','dxc-compile-api:ready','dxc-validate-api:started','dxc-validate-api:ready',
      'hlsl-compiler-dxc:ready','driver-pipeline-state:started','driver-pipeline-state:ready'];
    if (!equal(events.map(e => `${e.phase}:${e.state}`), expected)
        || events.some(e => e.shader !== 'specularSolarLighting' || e.airDx12CompilePhase !== 1
          || (e.state === 'ready' ? !Number.isFinite(e.wallMs) || e.wallMs < 0 : e.wallMs !== null))) throw Error('Complete nested phase inventory required');
    phases[mode] = Object.fromEntries(order.map(name => [name, events.find(e => e.phase === name && e.state === 'ready').wallMs]));
    const p = phases[mode];
    if (p['dxc-compile-api'] + p['dxc-validate-api'] > p['hlsl-compiler-dxc'] + .1
        || p['hlsl-lowering'] + p['hlsl-compiler-dxc'] + p['driver-pipeline-state'] > walls[mode] + .1) throw Error('Unenclosed phase timings');
    arm.reports.forEach((report, index) => {
      if (report.repeat !== index || report.backend !== 'Dx12' || report.adapter !== reference.adapter
          || report.capture !== reference.capture || report.expectedOutputSha256 !== reference.expectedOutputSha256
          || report.actualOutputSha256 !== reference.actualOutputSha256
          || !equal(report.stageProbes, reference.stageProbes) || !equal(report.stageProbeWordLayout, reference.stageProbeWordLayout)
          || report.diagnosticPassBoundaries !== true) throw Error('Full unchanged output/record identity required');
      const identity = report.shaderSourceCandidate;
      if (identity?.modifiedStage !== 'specularSolarLighting' || identity.productionShaderChanged !== false
          || identity.originalSha256 !== sha(original) || identity.candidateSha256 !== sha(mode === 'baseline' ? baseline : candidate.code)) throw Error('Report source identity differs');
    });
  }
  if (!equal(policies[0], policies[1])) throw Error('Compiler policy/owner changed');
  const reduction = 1 - walls.inline / walls.baseline;
  return {scope:'One source-bound DX12 debug screening pair; not cold/warm-controlled, Chrome, GPU cost or FPS acceptance',
    sourceHashes:{baseline:sha(baseline),inline:sha(candidate.code)}, outputSha256:reference.actualOutputSha256,
    exactToPriorNative:true, compileWallMilliseconds:walls, phaseMilliseconds:phases,
    compileReductionFraction:reduction, initialScreenThreshold:.2, initialScreenPassed:reduction >= .2,
    productionAccepted:false, note:'Two restored image repetitions are not repeated compilation samples. Cache state differs; do not infer intrinsic driver cost or deploy this candidate.'};
}
