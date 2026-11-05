import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {analyzeSolarTerminalTrial} from '../tools/analyze-solar-terminal-trial.mjs';
const input = JSON.parse(readFileSync(new URL('../docs/evidence/solar-terminal-inline-20261105-input.json',import.meta.url),'utf8'));
test('actual source-bound trial preserves all native words but fails total compile screen', () => {
  const result=analyzeSolarTerminalTrial(input);
  assert.equal(result.exactToPriorNative,true);
  assert.equal(result.initialScreenPassed,false);
  assert.equal(result.productionAccepted,false);
  assert.ok(result.compileWallMilliseconds.inline > result.compileWallMilliseconds.baseline);
  assert.ok(result.phaseMilliseconds.inline['dxc-compile-api'] < result.phaseMilliseconds.baseline['dxc-compile-api']);
});
test('trial rejects missing controls, records, source and phase identity', () => {
  for (const change of [
    v=>v.plan.solarSourceCandidate+='\n// foreign source',
    v=>v.proof.returnCount=4,
    v=>v.inline.reports.pop(),
    v=>v.inline.reports[1].repeat=0,
    v=>v.inline.reports[0].actualOutputSha256='0'.repeat(64),
    v=>v.inline.reports[0].stageProbes.pop(),
    v=>v.inline.reports[0].stageProbes[0].words[0]^=1,
    v=>v.inline.reports[0].shaderSourceCandidate.candidateSha256='0'.repeat(64),
    v=>v.inline.reports[0].diagnosticPassBoundaries=false,
    v=>v.inline.log=v.inline.log.replace('"profileStages":false','"profileStages":true'),
    v=>v.inline.log=v.inline.log.replace('"legacyFallback":false','"legacyFallback":true'),
    v=>v.inline.log=v.inline.log.split('\n').filter(s=>!s.includes('"phase":"dxc-validate-api"')).join('\n'),
  ]) {
    const value=structuredClone(input);change(value);
    assert.throws(()=>analyzeSolarTerminalTrial(value));
  }
});
