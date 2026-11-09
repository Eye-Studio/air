import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createIndirectCostAblation, summarizeIndirectCostPairs} from '../tools/research/indirect-cost-ablation.mjs';

const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
const canonical = selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray, 'indirect',
  {maxSpheres:32, worldGeometry:true, orbitalGeometry:false, primaryWater:false}), 'indirectMain');
const build = (role, source = canonical) => createIndirectCostAblation({canonical:source, role,
  functionRange:selector.functionRange, selectStageModuleSource:selector.selectStageModuleSource});

test('QA atmosphere ablation changes only radiance evaluation, not hit tests, weights or serial policy', () => {
  assert.equal(build('canonical'), canonical);
  const variant = build('flat-atmosphere');
  for (const name of ['pathIndirect', 'pathCosineSample', 'traceScene', 'indirectSunVisibility'])
    assert.equal(selector.functionRange(variant, name).text, selector.functionRange(canonical, name).text, name);
  const body = selector.functionRange(variant, 'secondaryBounceRadiance').text;
  assert.doesNotMatch(body, /getDiffuseSkyColorAt|sunAtmosphereColor/);
  assert.match(body, /indirectSunVisibility/);
  assert.match(body, /h\.emission/);
  assert.throws(() => build('runtime-fast'), /Assertion/);
  assert.throws(() => build('flat-atmosphere', canonical.replace('getDiffuseSkyColorAt(ro, rd)', 'otherSky(ro, rd)')));
});

test('fake secondary misses are explicitly destructive diagnostics and prune unreachable geometry', () => {
  const variant = build('flat-atmosphere-no-secondary');
  assert.notEqual(variant, canonical);
  const body = selector.functionRange(variant, 'pathIndirect').text;
  assert.match(body, /var h: Hit; h\.t = -1\.0;/);
  assert.doesNotMatch(body, /let h = traceScene/);
  assert.match(body, /indirect \* 0\.25/);
});

test('timing gate rejects short cohorts, within-pair drift and whole-window trends', () => {
  const pairs = (count, mutate = x => x) => Array.from({length:count}, (_, cohort) => mutate({
    role:'flat-atmosphere', cohort, beforeMs:4, variantMs:2, afterMs:4,
  }));
  const stable = summarizeIndirectCostPairs(pairs(16))[0];
  assert.equal(stable.timingAccepted, true); assert.equal(stable.medianRatio, 0.5);
  assert.equal(summarizeIndirectCostPairs(pairs(11))[0].timingAccepted, false);
  assert.equal(summarizeIndirectCostPairs(pairs(16, p => ({...p, afterMs:5})))[0].timingAccepted, false);
  assert.equal(summarizeIndirectCostPairs(pairs(16, p => ({...p, beforeMs:p.cohort < 8 ? 4 : 8,
    afterMs:p.cohort < 8 ? 4 : 8})))[0].timingAccepted, false);
  for (const beforeMs of [0, -1, Infinity, NaN])
    assert.throws(() => summarizeIndirectCostPairs(pairs(16, p => ({...p, beforeMs}))));
});
