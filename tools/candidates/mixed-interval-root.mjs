/** Isolated numeric candidate. No ordinary solver/default changes. */
export function createMixedIntervalRoot(source, functionRange) {
  if (/mixedInterval(?:Attempts|Skips|Repairs|Distance)/.test(source)) throw Error('Mixed root namespace collision');
  const root = functionRange(source, 'intersectGlobalReliefDistance');
  let hash = 2166136261;
  for (const c of root.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== 0xb3525c92) throw Error('Canonical relief root policy drift');
  const anchor = `    var tNext = min(t + stepT, tExit);
    let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);
    let fNext = nextTrace.x;`;
  const overlap = 'if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0';
  if (root.text.split(anchor).length !== 2 || root.text.split(overlap).length !== 2) throw Error('Mixed root insertion drift');
  const replacement = `    var tNext = min(t + stepT, tExit);
    let ordinaryNext = tNext;
    var intervalSkip = false;
    if (i % 4 == 0 && !retryConservative && f > 0.05 && stepT * rdLen < 32.0) {
      let proposal = min(tExit, t + 64.0 / rdLen);
      if (proposal > tNext) {
        mixedIntervalAttempts++;
        let bounds = mixedSegmentBounds(ro + rd * t, ro + rd * proposal, 2.0);
        if (bounds.valid > 0.5 && bounds.field.x > max(0.05, abs(proposal) * 1e-6)) {
          tNext = proposal;
          intervalSkip = true;
          mixedIntervalSkips++;
        }
      }
    }
    var nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);
    var fNext = nextTrace.x;
    if (intervalSkip && !(fNext > max(0.05, abs(tNext) * 1e-6) && fNext < 1e20)) {
      mixedIntervalRepairs++;
      mixedIntervalSkips--;
      intervalSkip = false;
      tNext = ordinaryNext;
      nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);
      fNext = nextTrace.x;
    }`;
  return `
var<private> mixedIntervalAttempts:u32=0u;
var<private> mixedIntervalSkips:u32=0u;
var<private> mixedIntervalRepairs:u32=0u;
` + root.text.replace('fn intersectGlobalReliefDistance(', 'fn mixedIntervalDistance(')
    .replace(anchor, replacement).replace(overlap, 'if (!intervalSkip && !retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0');
}
