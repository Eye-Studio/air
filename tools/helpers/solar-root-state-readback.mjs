import assert from 'node:assert/strict';

const reasons = [null, 'disabled', 'tiny-radius', 'interval-miss', 'direction-invalid',
  'initial-hit', 'tolerance-hit', 'bracket', 'interval-exit', 'iteration-budget'];

/** Decode exact root-state diagnostics; these are not timing or whole-trace witnesses. */
export function analyzeSolarRootStates(bytes, targets) {
  assert.ok(Buffer.isBuffer(bytes) && Array.isArray(targets) && targets.length > 0
    && bytes.length === targets.length * 12 * 128, 'Exact Solar root-state extent required');
  const pixels = targets.map(target => {
    const pixel = Array.isArray(target) ? target : target?.pixel;
    assert.ok(Array.isArray(pixel) && pixel.length === 2
      && pixel.every(n => Number.isSafeInteger(n) && n >= 0), 'Valid target pixel required');
    return [...pixel];
  });
  const events = [], budgetEvents = [], noProgressObservations = [];
  const reasonCounts = Object.fromEntries(reasons.slice(1).map(reason => [reason, 0]));
  let inactiveEvents = 0;
  for (let index = 0; index < targets.length * 12; index++) {
    const offset = index * 128;
    const words = Array.from({ length: 32 }, (_, i) => bytes.readUInt32LE(offset + i * 4));
    if (words.every(word => word === 0xffffffff)) { inactiveEvents++; continue; }
    const check = (condition, message) => assert.ok(condition, `Solar root event ${index}: ${message}`);
    check(!words.includes(0xffffffff), 'Partial poison record');
    const sampleIndex = index % 12, targetIndex = Math.floor(index / 12);
    check(words[12] === 1 && words[28] === 1 && words[30] === sampleIndex && words[31] === 0,
      'Invalid publication tags/sample');
    const reason = words[13], iterationCount = words[14], flags = words[29];
    check(reason >= 1 && reason <= 9, 'Invalid reason');
    check(iterationCount <= 1024 && (reason <= 5 ? iterationCount === 0 : iterationCount >= 1)
      && (reason !== 9 || iterationCount === 1024), 'Invalid iteration count');
    check(flags <= 15, 'Invalid flags');
    const f = i => bytes.readFloatLE(offset + i * 4);
    check([...Array.from({ length: 12 }, (_, i) => f(i)), f(15),
      ...Array.from({ length: 12 }, (_, i) => f(i + 16))].every(Number.isFinite), 'Nonfinite float');
    const origin = [f(0), f(1), f(2)], direction = [f(4), f(5), f(6)];
    const minT = f(3), maxT = f(7), tEnter = f(8), tExit = f(9);
    const previousT = f(10), previousF = f(11), result = f(15);
    const attemptedT = f(16), attemptedF = f(17), stepT = f(18), rate = f(19);
    const previousTrace = [f(20), f(21), f(22), f(23)];
    const nextTrace = [f(24), f(25), f(26), f(27)];
    check(minT > 0 && maxT > 0 && minT <= maxT, 'Invalid minT/maxT');
    if (reason >= 5) {
      check(Math.abs(Math.hypot(...direction) - 1) <= 1e-4, 'Non-unit live direction');
      check(tEnter <= tExit, 'Invalid live interval');
    }
    const attempted = reason >= 6;
    if (!attempted) {
      check(flags === 0 && [16, 17, 18, 19].every(i => f(i) === 0),
        'No-attempt state/flags must be zero');
      if (reason < 5) check(words.slice(20, 28).every((_, i) => f(i + 20) === 0),
        'Early-return traces must be zero');
      if (reason === 5) check(previousTrace.every((value, i) => value === nextTrace[i])
        && previousTrace[0] === previousF, 'Initial-hit trace must match the initial field');
    } else {
      check(Boolean(flags & 1) === (attemptedT === previousT)
        && Boolean(flags & 2) === (attemptedF === previousF), 'Inconsistent equality flags');
    }
    if ([1, 2, 3, 4, 8, 9].includes(reason)) check(result === -1, 'Miss result must be -1');
    if (reason === 5) check(result === previousT, 'Initial hit result must match previousT');
    if (reason === 6) check(result === attemptedT, 'Tolerance hit result must match attemptedT');
    if (reason === 7) check(result >= tEnter && result <= tExit
      && result >= minT && result <= maxT, 'Bracket result outside interval');
    const event = { eventIndex: index, targetIndex, pixel: [...pixels[targetIndex]], sampleIndex,
      origin, direction, minT, maxT, tEnter, tExit, previousT, previousF,
      attemptedT, attemptedF, stepT, rate, previousTrace, nextTrace,
      reason, reasonLabel: reasons[reason], iterationCount, flags, result,
      attempted, sameT: attempted && Boolean(flags & 1), sameF: attempted && Boolean(flags & 2),
      retryConservativeBefore: Boolean(flags & 4), retrySelectedAtLastAttempt: Boolean(flags & 8) };
    events.push(event); reasonCounts[event.reasonLabel]++;
    if (reason === 9) budgetEvents.push(event);
    if (event.sameT || event.sameF) noProgressObservations.push(event);
  }
  assert.ok(events.length > 0, 'Nonvacuous root-state events required');
  return { scopes: ['global-relief-root'],
    summary: { targetCount: targets.length, activeEvents: events.length, inactiveEvents, reasonCounts },
    events, budgetEvents, noProgressObservations,
    scope: 'Final attempted-step observations only; reason 9 proves budget exit, not all-step stagnation, GPU cost or game FPS' };
}
