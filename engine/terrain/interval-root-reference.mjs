const finite = value => typeof value === 'number' && Number.isFinite(value);

/** Diagnostic front-to-back reference for a caller-supplied continuous field.
 * enclose must conservatively bound THAT SAME field throughout its interval;
 * null means unknown, not empty. No monotonicity, GPU-f32, geometry or runtime
 * admission claim is made. Callback errors/invalid results propagate; they are
 * never converted into exclusion. Callbacks must be synchronous and stable.
 * tolerance is in ray-parameter units, not metres for a nonunit direction.
 */
export function findFirstFieldBracket({ sample, enclose, tRange, tolerance = .01, maxIntervals = 131072 } = {}) {
  if (typeof sample !== 'function' || typeof enclose !== 'function'
      || !Array.isArray(tRange) || tRange.length !== 2 || !tRange.every(finite)) {
    throw TypeError('Synchronous field callbacks and finite tRange required');
  }
  const [start, end] = tRange;
  if (!(end > start) || !finite(end - start) || !finite(tolerance) || tolerance <= 0
      || !Number.isSafeInteger(maxIntervals) || maxIntervals < 1 || maxIntervals > 131072) {
    throw RangeError('Finite increasing range, positive tolerance and bounded interval count required');
  }
  let visitedIntervals = 0, sampleCalls = 0, positiveIntervals = 0, prefixEnd = start;
  const readSample = t => {
    sampleCalls++;
    const value = sample(t);
    if (value !== null && !finite(value)) throw TypeError('Field sample must be finite number or null');
    return value;
  };
  const report = (status, interval, extra = {}) => Object.freeze({ status,
    interval: Object.freeze([...interval]), prefixEnd, visitedIntervals, sampleCalls, positiveIntervals,
    runtimeAdmission: false, ...extra });
  const unresolved = (reason, interval) => report('unresolved', interval, { reason });
  const first = readSample(start);
  if (first !== null && first <= 0) return unresolved(first < 0 ? 'start-inside' : 'start-zero', [start, start]);

  const pending = [[start, end]];
  while (pending.length) {
    const interval = pending.pop(), [lo, hi] = interval;
    if (visitedIntervals >= maxIntervals) return unresolved('interval-budget', interval);
    visitedIntervals++;
    const supplied = enclose(Object.freeze([lo, hi]));
    if (supplied !== null && (!Array.isArray(supplied) || supplied.length !== 2
        || !supplied.every(finite) || supplied[0] > supplied[1])) {
      throw TypeError('Field enclosure must be ordered finite pair or null');
    }
    const bound = supplied === null ? null : [supplied[0], supplied[1]];
    // DFS always visits the left child first. Only strictly positive bounds
    // retire a prefix; an unresolved earlier interval can never be bypassed.
    if (bound && bound[0] > 0) {
      prefixEnd = hi; positiveIntervals++;
      continue;
    }
    if (hi - lo <= tolerance) {
      if (!bound) return unresolved('unknown-enclosure', interval);
      const left = lo === start ? first : readSample(lo), right = readSample(hi);
      if (left === null || right === null) return unresolved('unknown-sample', interval);
      if (left < bound[0] || left > bound[1] || right < bound[0] || right > bound[1]) {
        throw RangeError('Endpoint samples contradict supplied enclosure');
      }
      if (left > 0 && right < 0) {
        return report('first-bracket', interval, { bracketFields: Object.freeze([left, right]) });
      }
      return unresolved(bound[1] < 0 ? 'negative-without-bracket' : 'no-strict-sign-bracket', interval);
    }
    const middle = lo + (hi - lo) / 2;
    if (!(middle > lo && middle < hi)) return unresolved('parameter-resolution', interval);
    pending.push([middle, hi], [lo, middle]);
  }
  return unresolved('no-root-in-range', [end, end]);
}
