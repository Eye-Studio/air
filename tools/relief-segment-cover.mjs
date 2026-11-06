const check = (ok, message) => { if (!ok) throw Error(`Relief segment cover: ${message}`); };
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function vector(value) {
  check((Array.isArray(value) || ArrayBuffer.isView(value) && !(value instanceof DataView))
    && value.length === 3, 'finite three-vector required');
  const copy = Array.from(value);
  check(copy.every(Number.isFinite), 'finite three-vector required');
  return copy;
}

/** Numerical partition explorer only; no portable F32 error or rejection certificate. */
export function coverReliefRayNumerically(model, ray, options = {}) {
  check(options && typeof options === 'object' && !Array.isArray(options), 'options object required');
  const { maxQueries = 4095, maxDepth = 24, minWorldLength = 0.01 } = options;
  check(Number.isInteger(maxQueries) && maxQueries >= 1 && maxQueries <= 65535
    && Number.isInteger(maxDepth) && maxDepth >= 0 && maxDepth <= 40
    && Number.isFinite(minWorldLength) && minWorldLength > 0, 'bounded options required');
  check(model && typeof model.querySegment === 'function' && digest(model.frameSha256)
    && digest(model.logicalSha256), 'model with pinned frame/source identities required');
  const frameSha256 = model.frameSha256, logicalSha256 = model.logicalSha256;
  const origin = vector(ray?.origin), direction = vector(ray?.direction);
  const minimumT = ray?.minimumT, maximumT = ray?.maximumT, speed = Math.hypot(...direction);
  check(Number.isFinite(speed) && speed > 0 && Number.isFinite(minimumT) && Number.isFinite(maximumT)
    && minimumT >= 0 && minimumT <= maximumT, 'finite nonzero ray and ordered nonnegative interval required');
  const worldLength = (maximumT - minimumT) * speed;
  check(Number.isFinite(worldLength) && [minimumT, maximumT].every(t => origin.every((v, i) =>
    Number.isFinite(v + direction[i] * t))), 'finite world extent required');
  const leaves = [], stack = [{ a: minimumT, b: maximumT, depth: 0 }];
  let queriedNodes = 0, deepest = 0;
  const identity = () => check(model.frameSha256 === frameSha256 && model.logicalSha256 === logicalSha256, 'model identity drift');
  while (stack.length) {
    const { a, b, depth } = stack.pop(), tolerance = Math.max(0.05, Math.max(Math.abs(a), Math.abs(b)) * 1e-6);
    deepest = Math.max(deepest, depth);
    let field = null, reason;
    identity();
    if (queriedNodes === maxQueries) reason = 'budget';
    else {
      const result = model.querySegment({ origin: [...origin], direction: [...direction], minimumT: a, maximumT: b }, { maxWork: 8192 });
      queriedNodes++; identity();
      check(result && result.frameSha256 === frameSha256 && result.logicalSha256 === logicalSha256
        && result.queryKind === 'ray-segment-numerical-model' && result.canRejectRay === false, 'query identity/kind/rejection contract drift');
      check((Array.isArray(result.field) || ArrayBuffer.isView(result.field) && !(result.field instanceof DataView))
        && result.field.length === 2, 'finite ordered field interval required');
      field = Array.from(result.field);
      check(field.every(Number.isFinite) && field[0] <= field[1], 'finite ordered field interval required');
      if (field[0] > tolerance) reason = 'clear';
      else if (field[1] <= 0) reason = 'nonpositive';
      else if (a === b) reason = 'point';
      else if (depth === maxDepth) reason = 'depth';
      else if ((b - a) * speed <= minWorldLength) reason = 'world-length';
      else {
        const midpoint = a + (b - a) / 2;
        if (midpoint === a || midpoint === b) reason = 'midpoint-stagnation';
        else {
          stack.push({ a: midpoint, b, depth: depth + 1 }, { a, b: midpoint, depth: depth + 1 });
          continue;
        }
      }
    }
    leaves.push({ interval: [a, b], field, tolerance, reason, depth,
      worldLength: (b - a) * speed, numericallyClear: reason === 'clear' });
  }
  leaves.sort((a, b) => a.interval[0] - b.interval[0]);
  check(leaves.length <= maxQueries * 2 + 1 && leaves[0].interval[0] === minimumT
    && leaves.at(-1).interval[1] === maximumT && leaves.every((leaf, i) => i === 0
      || leaf.interval[0] === leaves[i - 1].interval[1]), 'partition coverage invariant failed');
  const clear = leaves.filter(leaf => leaf.numericallyClear), unresolved = leaves.filter(leaf => !leaf.numericallyClear);
  const budget = leaves.filter(leaf => leaf.reason === 'budget');
  const length = list => list.reduce((sum, leaf) => sum + leaf.worldLength, 0);
  return { interval: [minimumT, maximumT], frameSha256, logicalSha256, leaves, queriedNodes,
    clearLeaves: clear.length, unresolvedLeaves: unresolved.length, budgetLeaves: budget.length,
    minFieldClearance: clear.length ? clear.reduce((minimum, leaf) => Math.min(minimum, leaf.field[0] - leaf.tolerance), Infinity) : null,
    maxDepth: deepest, worldLength, clearWorldLength: length(clear), unresolvedWorldLength: length(unresolved), budgetWorldLength: length(budget),
    numericallyPositiveCover: unresolved.length === 0, numericalOnly: true,
    canRejectRay: false, portableWgslCertificate: false, mappingCertificate: false, performanceAccepted: false,
    interpretation: 'Numerical model interval cover only; no proven F32 error guard, production rejection or runtime cost claim.' };
}
