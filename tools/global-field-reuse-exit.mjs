// Offline QA only: reuse existing field provenance, not another field evaluation.
// Rounded-context equality and the producer's global bound are not portable proofs.
import { createHash } from 'node:crypto';

const sourcePin = '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd';
export const GLOBAL_FIELD_REUSE_MANIFEST = Object.freeze({ qaOnly: true, sourceSha256: sourcePin,
  method: 'Existing whole-segment global ball with post-coordinate spatial full-field provenance',
  roundedContextEquivalenceProven: false, portableWgslCertificate: false, canRejectRay: false,
  performanceAccepted: false, qualityAccepted: false, ordinaryAccepted: false });
export const GLOBAL_FIELD_REUSE_EXIT_MANIFEST = GLOBAL_FIELD_REUSE_MANIFEST;

export const GLOBAL_FIELD_REUSE_PARENT_ORIGINAL = `    if (distance > 1.0) {
      let ll = globalReliefLatLon(globalReliefDirection(pos));
      let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
      let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
      let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
      if (localERP.x > 0.0) {
        return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
      }
      return vec4f(parentField, parentBound, distance, 0.0);
    }
`;
export const GLOBAL_FIELD_REUSE_PARENT = GLOBAL_FIELD_REUSE_PARENT_ORIGINAL
  .replace('      let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);',
    `      let qaReuseParentHeight = globalReliefSampleHeight(ll.x, ll.y);
      let parentField = globalReliefRadialAltitude(pos) - qaReuseParentHeight;`)
  .replace('      return vec4f(parentField, parentBound, distance, 0.0);',
    `      let qaReuseLast = vec2f(frame.east.w, frame.north.w) - vec2f(1.0);
      let qaReuseFullField = all(abs(coordinate) <= vec2f(1e30))
        && (any(coordinate < vec2f(0.0)) || any(coordinate > qaReuseLast))
        && abs(qaReuseParentHeight) >= bitcast<f32>(0x00800000u)
        && abs(qaReuseParentHeight) <= 12000.0;
      return vec4f(parentField, parentBound, distance, select(0.0, -1.0, qaReuseFullField));`);

export const GLOBAL_FIELD_REUSE_EXIT_CHECK = `  if (trace.w < -0.5) {
    let qaReuseExitTolerance = max(0.05, max(abs(t), abs(tExit)) * 1.0e-6);
    let qaReuseExitBound = globalRelief[6] * rdLen * (tExit - t) * 1.00001;
    if (f > qaReuseExitBound + qaReuseExitTolerance) { return miss; }
  }
`;

function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Global field reuse anchor drift');
  return text.replace(before, after);
}

export function transformGlobalFieldReuseExit(source, selector) {
  if (typeof source !== 'string' || createHash('sha256').update(source).digest('hex') !== sourcePin
      || typeof selector?.functionRange !== 'function') throw Error('Exact current Solar and selector required');
  if (/\bqaReuse\w*\b/.test(source)) throw Error('Global field reuse namespace collision');
  const get = name => {
    const range = selector.functionRange(source, name);
    if (!range || source.slice(range.start, range.end) !== range.text) throw Error('Canonical reuse function range required');
    return range;
  };
  const trace = get('globalReliefTraceSample'), root = get('intersectGlobalReliefDistance');
  for (const marker of ['singlePointReliefSource:v3-parent1-no-camera', 'pointSampleFusion:v3-single-invocation', 'pointParentElision:exact-weight-one']) {
    if (source.split(marker).length !== 2) throw Error('Fused dry single-v3 source required');
  }
  // The broad branch contains an identical parent body. Split only AFTER the
  // canonical frame/coordinate construction; never tag the broad return.
  const frameAnchor = '    let frame = globalReliefPointFrameAt(d);\n    let coordinate = pointHeightCoordinate(frame, pos);\n';
  if (trace.text.split(frameAnchor).length !== 2) throw Error('Post-coordinate trace boundary changed');
  const boundary = trace.text.indexOf(frameAnchor) + frameAnchor.length;
  const rewrittenTrace = trace.text.slice(0, boundary)
    + once(trace.text.slice(boundary), GLOBAL_FIELD_REUSE_PARENT_ORIGINAL, GLOBAL_FIELD_REUSE_PARENT);
  const loop = '  for (var i = 0; i < stepLimit; i = i + 1) {';
  const initialHit = `  if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {
    return t;
  }
`;
  if (root.text.split(initialHit + loop).length !== 2) throw Error('Initial hit/loop boundary changed');
  const rewrittenRoot = once(root.text, initialHit + loop, initialHit + GLOBAL_FIELD_REUSE_EXIT_CHECK + loop);
  let result = source;
  for (const edit of [{ ...trace, text: rewrittenTrace }, { ...root, text: rewrittenRoot }].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}
