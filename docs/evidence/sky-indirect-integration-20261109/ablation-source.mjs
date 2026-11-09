import assert from 'node:assert/strict';

/** Destructive cost diagnostics, NEVER a runtime quality option. These variants
 * deliberately change radiance; their timings are not an optimization result.
 */
export function createIndirectCostAblation({canonical, role, functionRange, selectStageModuleSource}) {
  assert.ok(['canonical', 'flat-atmosphere', 'flat-atmosphere-no-secondary'].includes(role));
  if (role === 'canonical') return canonical;
  const replaceFunction = (source, name, edit) => {
    const range = functionRange(source, name), next = edit(range.text);
    assert.notEqual(next, range.text, name);
    assert.equal(source.split(range.text).length, 2);
    return source.replace(range.text, next);
  };
  let source = replaceFunction(canonical, 'secondaryBounceRadiance', body => {
    for (const token of ['getDiffuseSkyColorAt(ro, rd)', 'sunAtmosphereColor(pos)'])
      assert.equal(body.split(token).length, 2, token);
    return body.replace('getDiffuseSkyColorAt(ro, rd)', 'vec3f(1.0)')
      .replace('sunAtmosphereColor(pos)', 'vec3f(1.0)');
  });
  if (role === 'flat-atmosphere-no-secondary') {
    source = replaceFunction(source, 'pathIndirect', body => {
      const token = '    let h = traceScene(sampleRo, sampleDir);';
      assert.equal(body.split(token).length, 2);
      return body.replace(token, '    var h: Hit; h.t = -1.0;');
    });
  }
  return selectStageModuleSource(source, 'indirectMain');
}

export function summarizeIndirectCostPairs(pairs, maxDrift = 0.05, roles = ['flat-atmosphere', 'flat-atmosphere-no-secondary']) {
  assert.ok(Array.isArray(pairs) && Number.isFinite(maxDrift) && maxDrift > 0 && maxDrift < 1);
  assert.ok(Array.isArray(roles)&&roles.length>0&&new Set(roles).size===roles.length&&roles.every(role=>typeof role==='string'&&role));
  assert.ok(pairs.every(pair => roles.includes(pair.role)));
  const median = values => {
    const sorted = values.toSorted((a, b) => a - b), i = sorted.length >> 1;
    return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) * 0.5;
  };
  return roles.map(role => {
    const selected = pairs.filter(pair => pair.role === role);
    const evaluated = selected.map(pair => {
      assert.ok([pair.beforeMs, pair.variantMs, pair.afterMs].every(x => Number.isFinite(x) && x > 0));
      const referenceMs = (pair.beforeMs + pair.afterMs) * 0.5;
      const drift = Math.abs(pair.afterMs - pair.beforeMs) / referenceMs;
      return {...pair, referenceMs, drift, ratio: pair.variantMs / referenceMs, stationary: drift <= maxDrift};
    });
    const stable = evaluated.filter(pair => pair.stationary);
    const split = stable.length >> 1;
    const trend = split > 0 ? Math.abs(median(stable.slice(0,split).map(pair => pair.referenceMs))
      - median(stable.slice(split).map(pair => pair.referenceMs))) / median(stable.map(pair => pair.referenceMs)) : null;
    return {role, pairs: evaluated, stablePairs: stable.length, totalPairs: evaluated.length,
      timingAccepted: stable.length >= 12 && stable.length >= selected.length * 0.8 && trend <= maxDrift,
      referenceTrend: trend,
      medianRatio: stable.length ? median(stable.map(pair => pair.ratio)) : null,
      medianReferenceMs: stable.length ? median(stable.map(pair => pair.referenceMs)) : null};
  });
}
