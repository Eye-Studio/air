// Isolated empirical directional-bound candidate. The point helper's radius,
// trig and rate margins are reused, NOT a portable WGSL/f32 certificate.
// No signed-monotonic skip, geometry substitution or default admission.
export const PARENT_ERP_CANDIDATE_REVISION = 'positive-grazing-v3';
const PINS = Object.freeze({
  globalReliefFineCoordinate: 0x4c074b0b, globalReliefFineWeight: 0x3a0d4264,
  globalReliefPrimaryHeight: 0xa9e06902, globalReliefSampleHeight: 0x11ae358e,
  globalReliefParentVersion: 0x053830b7, globalReliefDirection: 0xb05833af,
  globalReliefLatLon: 0xd27bec75, globalReliefRadialAltitude: 0x162c8fef,
  globalReliefIntervalProduct: 0xfa20db58, globalReliefPointVector: 0x0d761739,
  globalReliefPointTraceDistance: 0xc5af8e4d,
  globalReliefTraceSample: 0xca82fedf, intersectGlobalReliefDistance: 0xb3525c92,
});

const HELPER = `
fn parentERPDirectionalTrace(pos: vec3f, rd: vec3f, ll: vec2f,
  field: f32, parentBound: f32, tangentSpeed: f32, pointDistance: f32) -> vec2f {
  let invalid = vec2f(-1.0, 0.0);
  if (globalRelief[0] != 3.0 || globalReliefParentVersion() != 1.0
    || globalRelief[9] <= 0.0 || globalRelief[10] != 602.0) { return invalid; }
  let rdLen = length(rd);
  // Radius envelopes assume an exterior segment before its first root.
  // Interior/near-band starts retain the original bound instead.
  if (!(rdLen > 1e-12 && rdLen < 1e20 && field > 0.05 && field < 1e20
    && parentBound >= 1.0 && parentBound <= 10000.0 && pointDistance > 1.0)) { return invalid; }
  let direction = globalReliefDirection(pos);
  // Cost admission only: the old certified trace remains the fallback.
  if (!(abs(direction.y) < 0.999999) || abs(dot(rd, direction)) > 0.05 * rdLen) { return invalid; }
  let rate = min(parentBound * rdLen,
    rdLen + sqrt(max(0.0, parentBound * parentBound - 1.0)) * tangentSpeed);
  if (!(rate > 0.0 && rate < 1e20)) { return invalid; }
  let coordinate = globalReliefFineCoordinate(ll.x, ll.y) * 60.0 + vec2f(0.5);
  if (!all(abs(coordinate) < vec2f(1e6))) { return invalid; }
  let lower = floor(coordinate) - vec2f(1.0);
  let upper = lower + vec2f(3.0);
  // Weight one throughout the full rectangle, not merely at this position.
  if (any(lower < vec2f(30.5)) || any(upper > vec2f(570.5))) { return invalid; }
  let first = vec2u(lower);
  let data = u32(globalRelief[9]);
  if (data > arrayLength(&globalRelief)
    || 602u * 602u > arrayLength(&globalRelief) - data) { return invalid; }
  let cellsPerRadian = 60.0 * 57.29577951308232;
  let span = (upper - lower) / cellsPerRadian;
  let latitude = radians(ll.x);
  let cosine = max(0.0, cos(abs(latitude) + span.y) - 0.00001);
  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;
  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;
  if (!(radius > 0.0 && outer >= radius && outer < 1e20 && cosine > 0.000001)) { return invalid; }
  let edge = min(coordinate - lower, upper - coordinate) / cellsPerRadian;
  let localReach = radius * min(sin(edge.y), cosine * sin(edge.x)) - 2.0;
  let reach = min(pointDistance, localReach);
  let safeDistance = abs(field) / rate * rdLen;
  // Reject before the sixteen fine-node reads, as in the point-local helper.
  if (!(reach > 1.0 && reach > safeDistance)) { return invalid; }
  var dx = vec2f(1e30, -1e30);
  var dy = vec2f(1e30, -1e30);
  var previous = vec4f(0.0);
  for (var y = 0u; y < 4u; y++) {
    let at = data + (first.y + y) * 602u + first.x;
    let row = globalReliefPointVector(at);
    if (!(all(row >= vec4f(-12000.0)) && all(row <= vec4f(10000.0)))) { return invalid; }
    let deltaX = row.yzw - row.xyz;
    dx = vec2f(min(dx.x, min(min(deltaX.x, deltaX.y), deltaX.z)),
      max(dx.y, max(max(deltaX.x, deltaX.y), deltaX.z)));
    if (y > 0u) {
      let delta = row - previous;
      dy = vec2f(min(dy.x, min(min(delta.x, delta.y), min(delta.z, delta.w))),
        max(dy.y, max(max(delta.x, delta.y), max(delta.z, delta.w))));
    }
    previous = row;
  }
  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));
  let north = cross(direction, east);
  let cosMin = max(0.000001, cos(abs(latitude) + span.y) - 0.00001);
  let cosMax = min(1.0, cos(max(0.0, abs(latitude) - span.y)) + 0.00001);
  let eastSpeed = globalReliefIntervalProduct(vec2f(dot(rd, east)) + vec2f(-1.0, 1.0) * span.x * rdLen,
    vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
  let northSpeed = globalReliefIntervalProduct(vec2f(dot(rd, north)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen,
    vec2f(1.0 / outer, 1.0 / radius));
  let longitudeRate = globalReliefIntervalProduct(dx * cellsPerRadian, eastSpeed);
  // ERP Y increases south: negate AND reverse the ordered node-delta interval.
  let latitudeRate = globalReliefIntervalProduct(dy.yx * (-cellsPerRadian), northSpeed);
  let radialRate = vec2f(dot(rd, direction)) + vec2f(-1.0, 1.0) * (span.x + span.y) * rdLen;
  let derivative = radialRate - longitudeRate.yx - latitudeRate.yx;
  let bound = (max(abs(derivative.x), abs(derivative.y)) * 1.001 + 0.0001 * rdLen) / rdLen;
  if (!(bound > 0.0 && bound < 10000.0 && bound * rdLen < rate)) { return invalid; }
  return vec2f(bound, reach);
}
`;

const PARENT_RETURN = `      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);`;
const REPLACEMENT = `      let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
      let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
      let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
      if (localERP.x > 0.0) {
        return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
      }
      return vec4f(parentField, parentBound, distance, 0.0);`;

/** Pure source transform; accepts canonical Expand or untraced actual replay.
 * Captured-relief query-count instrumentation is retained. Other source drift,
 * including the separate full trace instrumentation, deliberately fails closed.
 */
export function applyParentERPDirectionalSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || /\bparentERP|\blocalERP\b/.test(source)) {
    throw Error('Unmodified parent ERP source and functionRange required');
  }
  let target;
  for (const [name, expected] of Object.entries(PINS)) {
    const range = functionRange(source, name);
    if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
      || range.start < 0 || range.end > source.length || range.end <= range.start
      || range.text !== source.slice(range.start, range.end)) throw Error('Parent ERP function range drift: ' + name);
    let text = range.text.replace(/\r\n/g, '\n');
    if (name === 'globalReliefTraceSample') {
      target = { ...range, text };
      text = text.replace('{ capturedReliefQueries++;', '{');
    }
    let hash = 2166136261;
    for (const c of text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
    if (hash !== expected && !(name === 'globalReliefTraceSample' && hash === 0x5f0d80db)) {
      throw Error('Canonical parent ERP dependency drift: ' + name);
    }
  }
  for (const constant of ['const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;', 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;']) {
    if (source.split(constant).length !== 2) throw Error('Canonical solver constant drift');
  }
  if (target.text.split(PARENT_RETURN).length !== 2) throw Error('Parent-only return anchor drift');
  return source.slice(0, target.start) + HELPER + target.text.replace(PARENT_RETURN, REPLACEMENT) + source.slice(target.end);
}

/** Only SpecularExpand changes; all other files and manifest retain identity. */
export function applyParentERPDirectionalGraph(graph, functionRange) {
  const file = 'specular-expand.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('SpecularExpand graph required');
  }
  return { ...graph, files: { ...graph.files, [file]: applyParentERPDirectionalSource(graph.files[file], functionRange) } };
}
