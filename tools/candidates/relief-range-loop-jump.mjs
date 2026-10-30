import { RELIEF_INTERVAL_WGSL } from './relief-interval-wgsl.mjs';
import { RELIEF_RANGE_PROBE_HELPERS } from '../relief-range-probe-fixture.mjs';
import { assertReliefRangeScalarSource } from './relief-range-initial-jump.mjs';

const defaultHelpers = RELIEF_RANGE_PROBE_HELPERS + `
fn reliefRangeLoopField(frame: PointHeightFrame, coords: vec4f, altitude: vec2f,
  p: ReliefRangePosition) -> vec2f {
  return reliefRangeField(frame, coords, altitude);
}
`;

/** Private empirical scheduling candidate, not a portable enclosure proof or
 * default admission. A jump consumes one canonical iteration; UNKNOWN retains
 * the entire original fallback. Counters are invocation-private diagnostics.
 */
export function installReliefRangeLoopJump(source, functionRange, { helpersWGSL = defaultHelpers, recordRejectionReasons = false } = {}) {
  if (typeof recordRejectionReasons !== 'boolean') throw TypeError('Rejection diagnostic must be boolean');
  if (typeof source !== 'string' || /\brangeLoop(?:Jumps|Attempts)\b|\bfn\s+reliefRange/.test(source)) {
    throw Error('Unmodified scalar loop source required');
  }
  if (typeof helpersWGSL !== 'string' || !/\bfn\s+reliefRangeLoopField\s*\(/.test(helpersWGSL)) {
    throw TypeError('helpersWGSL must provide reliefRangeLoopField');
  }
  const range = assertReliefRangeScalarSource(source, functionRange);
  const anchor = '    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);\n';
  if (range.text.split(anchor).length !== 2) throw Error('Canonical step anchor drift');
  let jump = `    // range-loop-jump: separate empirical certificate, never a derivative.
    if ((globalRelief[0] == 3.0 || globalRelief[0] == 4.0) && f > 0.1
      && i % 4 == 0 && rangeLoopAttempts < 8u && rangeLoopJumps < 1025u
      && stepT * rdLen < 16.0) {
      let proposed = min(t + min(64.0, max(4.0, trace.z * 0.5)) / rdLen, tExit);
      if (proposed > min(t + stepT, tExit)) {
        rangeLoopAttempts += 1u;
        let intervalPosition = reliefRangePosition(ro, rd, vec2f(t, proposed));
        let frame = globalReliefPointFrame();
        let coordinateRange = reliefRangeCoordinate(frame, intervalPosition);
        let altitudeRange = reliefRangeAltitude(intervalPosition);
        let fieldRange = reliefRangeLoopField(frame, coordinateRange, altitudeRange, intervalPosition);
        let tolerance = max(0.05, abs(proposed) * 1e-6);
        let toleranceUpper = reliefRangePad(tolerance, tolerance, 4u).y;
        if (reliefRangeValid(fieldRange) && fieldRange.x > toleranceUpper) {
          let proposedTrace = globalReliefTraceSample(ro + rd * proposed, rd, tangentSpeed);
          let finiteTrace = all((bitcast<vec4u>(proposedTrace) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
          if (finiteTrace && proposedTrace.x > toleranceUpper && proposedTrace.y > 0.0 && proposedTrace.z > 0.0
            && (proposedTrace.w == 0.0 || proposedTrace.w == 1.0)) {
            t = proposed;
            trace = proposedTrace;
            f = trace.x;
            retryConservative = false;
            rangeLoopJumps += 1u;
            if (t >= tExit) { return miss; }
            continue;
          } else {
            // Preserve t/f/trace/retry; stop further attempts and expose failure.
            rangeLoopJumps = 1025u;
          }
        }
      }
    }
`;
  if (recordRejectionReasons) {
    const gate = '        if (reliefRangeValid(fieldRange) && fieldRange.x > toleranceUpper) {';
    jump = jump.replace(gate, `        if (!reliefRangeValid(fieldRange)) { rangeLoopRejectionMask |= 1u; }
        else if (!(fieldRange.x > toleranceUpper)) { rangeLoopRejectionMask |= 2u; }
${gate}`);
  }
  return RELIEF_INTERVAL_WGSL + helpersWGSL
    + '\nvar<private> rangeLoopJumps:u32=0u;\nvar<private> rangeLoopAttempts:u32=0u;\n'
    + (recordRejectionReasons ? 'var<private> rangeLoopRejectionMask:u32=0u;\n' : '')
    + source.slice(0, range.start) + range.text.replace(anchor, anchor + jump) + source.slice(range.end);
}
