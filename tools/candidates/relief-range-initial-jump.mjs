import { RELIEF_INTERVAL_WGSL } from './relief-interval-wgsl.mjs';
import { RELIEF_RANGE_PROBE_HELPERS } from '../relief-range-probe-fixture.mjs';

/** Experimental v3-only arithmetic envelope; NOT a portable certificate or
 * production admission. Canonical geometry, budgets and fallback stay intact.
 */
export function assertReliefRangeScalarSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || source.includes('reliefRangeInitialJump')) throw Error('Unmodified scalar source required');
  const range = functionRange(source, 'intersectGlobalReliefDistance');
  let hash = 2166136261;
  for (const c of range.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== 0xb3525c92 || source.slice(range.start, range.end) !== range.text) throw Error('Canonical relief solver drift');
  for (const [name, pin] of [['pointHeightCoordinate', 0x9f3f7bda], ['pointHeightSample', 0x20504069],
    ['globalReliefRadialAltitude', 0x162c8fef], ['globalReliefField', 0x59e9b086], ['globalReliefSampleHeight', 0x11ae358e]]) {
    let value = 2166136261;
    for (const c of functionRange(source, name).text) value = Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0;
    if (value !== pin) throw Error(`Enclosure source drift: ${name}`);
  }
  return range;
}

export function installReliefRangeInitialJump(source, functionRange) {
  const range = assertReliefRangeScalarSource(source, functionRange);
  const anchor = '  for (var i = 0; i < stepLimit; i = i + 1) {';
  if (range.text.split(anchor).length !== 2) throw Error('Scalar loop anchor drift');
  const jump = `  if (globalRelief[0] == 3.0 && f > 16.0) {
    let proposed = min(t + 128.0 / rdLen, tExit);
    var canonicalRate = trace.y * rdLen;
    if (trace.w < 0.5) {
      canonicalRate = min(canonicalRate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);
    }
    let canonicalStep = min(abs(f) / canonicalRate * GLOBAL_RELIEF_OVERRELAX, trace.z / rdLen);
    if (proposed > min(t + canonicalStep, tExit)) {
      let intervalPosition = reliefRangePosition(ro, rd, vec2f(t, proposed));
      let frame = globalReliefPointFrame();
      let coordinateRange = reliefRangeCoordinate(frame, intervalPosition);
      let altitudeRange = reliefRangeAltitude(intervalPosition);
      let fieldRange = reliefRangeField(frame, coordinateRange, altitudeRange);
      let tolerance = max(0.05, abs(proposed) * 1e-6);
      let toleranceUpper = reliefRangePad(tolerance, tolerance, 4u).y;
      if (reliefRangeValid(fieldRange) && fieldRange.x > toleranceUpper) {
        // Separate advance path: never reinterpret clearance as a derivative.
        let proposedTrace = globalReliefTraceSample(ro + rd * proposed, rd, tangentSpeed);
        let finiteTrace = all((bitcast<vec4u>(proposedTrace) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
        if (finiteTrace && proposedTrace.x > toleranceUpper && proposedTrace.y > 0.0 && proposedTrace.z > 0.0
          && (proposedTrace.w == 0.0 || proposedTrace.w == 1.0)) {
          t = proposed;
          trace = proposedTrace;
          f = trace.x;
          reliefRangeInitialJumpCount += 1u;
        } else {
          // Keep original state and make this empirical contradiction fail the
          // numeric runner's advance-count validation, rather than hide it.
          reliefRangeInitialJumpCount = 1025u;
        }
      }
    }
  }
`;
  return RELIEF_INTERVAL_WGSL + RELIEF_RANGE_PROBE_HELPERS
    + '\nvar<private> reliefRangeInitialJumpCount:u32=0u;\n'
    + source.slice(0, range.start) + range.text.replace(anchor, jump + anchor) + source.slice(range.end);
}
