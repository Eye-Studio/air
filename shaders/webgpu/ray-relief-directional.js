/** Shared, opt-in Expand and scoped Solar directional-bound builders. Not wired by this module.
 * Exact reviewed positive-grazing-v3 + composition-v1 WGSL; no host/tool dependencies.
 * Ideal real-arithmetic radius outline, assuming trusted height extrema and the
 * canonical shell start: positive parent field puts r0 above R+minHeight. ERP
 * reach <= 1.5/(60*180/pi) times inner radius (~4.37e-4); grazing bounds inward
 * movement by 0.05 times reach. The corresponding radial excursion (~2.2e-5
 * times radius, including the outward quadratic term) fits the 1e-4 padding.
 * This uses geometric containment, NOT coincident parent/blended first roots.
 * Projection, trig, mix, f32 rounding and metadata validity remain separate
 * obligations: these comments are NOT a portable numerical certificate.
 */
(function () {
// Isolated empirical directional-bound candidate. The point helper's radius,
// trig and rate margins are reused, NOT a portable WGSL/f32 certificate.
// No signed-monotonic skip, geometry substitution or default admission.
const PARENT_ERP_CANDIDATE_REVISION = 'positive-grazing-v3';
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
function applyParentERPDirectionalSource(source, functionRange) {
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
    if (hash !== expected) throw Error('Canonical parent ERP dependency drift: ' + name);
  }
  for (const constant of ['const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;', 'const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;']) {
    if (source.split(constant).length !== 2) throw Error('Canonical solver constant drift');
  }
  if (target.text.split(PARENT_RETURN).length !== 2) throw Error('Parent-only return anchor drift');
  return source.slice(0, target.start) + HELPER + target.text.replace(PARENT_RETURN, REPLACEMENT) + source.slice(target.end);
}


// Isolated real-arithmetic composition bound using the existing empirical
// point/ERP outward margins. NOT a portable f32/root-equivalence certificate.
// No signed-monotonic jump, new resource, changed field or ordinary admission.
// Parent component must be exterior (>0.05); interior/near-band blends retain
// the original scalar fallback. Never coerce its field to gain admission.
const BLEND_ERP_CANDIDATE_REVISION = 'composition-v1';

const INSERT = `    // blendERP: both field components must share the same certified segment.
    if (globalRelief[0] == 3.0 && globalReliefParentVersion() == 1.0
      && frame.up.w > 0.0 && frame.up.w < 1e20
      && all(abs(frame.grid.zw) > vec2f(0.0)) && all(abs(frame.grid.zw) < vec2f(1e20))) {
      let blendERPLen = length(rd);
      if (blendERPLen > 1e-12 && blendERPLen < 1e20 && reach > safeDistance) {
        let blendERPBodyOrigin = normalize(uCamPos() - uBodyCenter())
          * (uGravityBodyRadius() + uCameraHeight()) + pos - uCamPos();
        let blendERPTangent = min(blendERPLen,
          length(cross(blendERPBodyOrigin, rd)) / (uGravityBodyRadius() + globalRelief[4]));
        let blendERPParentField = globalReliefRadialAltitude(pos) - parentHeight;
        // This numeric cap is POINT CELL reach, not point-entry distance.
        // We are already in the actor blend; an actor-entry lookup is invalid here.
        let blendERPParent = parentERPDirectionalTrace(pos, rd, ll, blendERPParentField,
          globalRelief[d + 3u], blendERPTangent, reach);
        let blendERPReach = min(reach, blendERPParent.y);
        if (blendERPParent.x > 0.0 && blendERPParent.x < 10000.0
          && blendERPReach > 1.0 && blendERPReach > safeDistance && blendERPReach < 1e20) {
          let blendERPDirection = globalReliefDirection(pos);
          let blendERPEast = normalize(cross(vec3f(0.0, 1.0, 0.0), blendERPDirection));
          let blendERPNorth = cross(blendERPDirection, blendERPEast);
          let blendERPEastSpeed = globalReliefIntervalProduct(
            vec2f(dot(rd, blendERPEast)) + vec2f(-1.0, 1.0) * span.x * blendERPLen,
            vec2f(1.0 / (outer * cosMax), 1.0 / (radius * cosMin)));
          let blendERPNorthSpeed = globalReliefIntervalProduct(
            vec2f(dot(rd, blendERPNorth)) + vec2f(-1.0, 1.0) * (span.x + span.y) * blendERPLen,
            vec2f(1.0 / outer, 1.0 / radius));
          let blendERPLongitude = globalReliefIntervalProduct(dx * frame.grid.z, blendERPEastSpeed);
          let blendERPLatitude = globalReliefIntervalProduct(dy.yx * frame.grid.w, blendERPNorthSpeed);
          let blendERPRadial = vec2f(dot(rd, blendERPDirection))
            + vec2f(-1.0, 1.0) * (span.x + span.y) * blendERPLen;
          let blendERPDerivative = blendERPRadial - blendERPLongitude.yx - blendERPLatitude.yx;
          let blendERPPointBound = (max(abs(blendERPDerivative.x), abs(blendERPDerivative.y))
            * 1.001 + 0.0001 * blendERPLen) / blendERPLen;
          // Hparent' = radial' - Fparent'; all rates below are per metre.
          let blendERPParentHeightBound = max(abs(blendERPRadial.x), abs(blendERPRadial.y))
            / blendERPLen + blendERPParent.x;
          let blendERPDelta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight))
            + blendERPParentHeightBound * blendERPReach;
          // w=wx*wy with wx,wy in [0,1]; sum the active-axis rates, not their norm.
          let blendERPWeightRate = 1.5 / frame.up.w * (
            select(0.0, max(abs(blendERPEastSpeed.x), abs(blendERPEastSpeed.y)) * abs(frame.grid.z), blendAxes.x)
            + select(0.0, max(abs(blendERPNorthSpeed.x), abs(blendERPNorthSpeed.y)) * abs(frame.grid.w), blendAxes.y)) / blendERPLen;
          let blendERPBound = (max(blendERPParent.x, blendERPPointBound)
            + blendERPDelta * blendERPWeightRate) * 1.001 + 0.0001;
          // Compare against the old effective scalar rate without changing its
          // original fallthrough below. These duplicate scalar terms do no reads.
          let blendERPReferenceDelta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight))
            + parentSlope * outer * length(span);
          let blendERPReferenceFine = length(vec2f(max(abs(dx.x), abs(dx.y)) * frame.grid.z / cosMin,
            max(abs(dy.x), abs(dy.y)) * abs(frame.grid.w))) / radius;
          let blendERPReferenceBlend = 1.5 * blendERPReferenceDelta / (frame.up.w * radius)
            * length(select(vec2f(0.0), abs(frame.grid.zw) / vec2f(cosMin, 1.0), blendAxes));
          let blendERPReferenceSlope = max(parentSlope, blendERPReferenceFine) + blendERPReferenceBlend;
          let blendERPReferenceBound = min(globalRelief[6], sqrt(1.0 + blendERPReferenceSlope * blendERPReferenceSlope) * 1.001);
          let blendERPReferenceRate = min(blendERPReferenceBound,
            1.0 + sqrt(max(0.0, blendERPReferenceBound * blendERPReferenceBound - 1.0)) * blendERPTangent / blendERPLen);
          if (blendERPBound > 0.0 && blendERPBound < 10000.0 && blendERPBound < blendERPReferenceRate) {
            return vec3f(blendERPBound, blendERPReach, 1.0);
          }
        }
      }
    }
`;

function pinnedRange(source, name, expected, functionRange) {
  const range = functionRange(source, name);
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
    || range.start < 0 || range.end <= range.start || range.end > source.length
    || range.text !== source.slice(range.start, range.end)) throw Error('Blend ERP function range drift');
  const text = range.text.replace(/\r\n/g, '\n');
  let hash = 2166136261;
  for (const c of text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== expected) throw Error('Blend ERP dependency drift: ' + name);
  return { ...range, text };
}

/** Apply parent ERP first, then insert ONLY in the original point-blend branch.
 * Supports canonical Expand and plain (untraced) actual-relief replay source.
 */
function applyBlendERPDirectionalSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function' || /\bblendERP/.test(source)) {
    throw Error('Unmodified blend ERP source and functionRange required');
  }
  if (PARENT_ERP_CANDIDATE_REVISION !== 'positive-grazing-v3') throw Error('Parent ERP revision drift');
  pinnedRange(source, 'globalReliefPointLocalTrace', 0x4a256062, functionRange);
  const parent = applyParentERPDirectionalSource(source, functionRange);
  pinnedRange(parent, 'parentERPDirectionalTrace', 0x20b975e0, functionRange);
  const local = pinnedRange(parent, 'globalReliefPointLocalTrace', 0x4a256062, functionRange);
  const anchor = '    let delta = max(abs(heights.x - parentHeight), abs(heights.y - parentHeight)) + parentSlope * outer * length(span);';
  if (local.text.split(anchor).length !== 2) throw Error('Point blend insertion anchor drift');
  return parent.slice(0, local.start) + local.text.replace(anchor, INSERT + anchor) + parent.slice(local.end);
}

function applySpecularReliefDirectionalGraph(graph, functionRange) {
  const file = 'specular-expand.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('SpecularExpand graph required');
  }
  return { ...graph, files: { ...graph.files, [file]: applyBlendERPDirectionalSource(graph.files[file], functionRange) } };
}

const SKY_ORIGINAL = Object.freeze({
  getSkyColorInternal: 0x8fd33308, specularSolarLight: 0x06276d98,
  globalReliefField: 0x59e9b086, globalReliefPointLocalTrace: 0x4a256062,
  globalReliefTraceSample: 0xca82fedf, intersectGlobalReliefDistance: 0xb3525c92,
  intersectGravityBodyDistanceHit: 0x3e6a122c, intersectGravityBody: 0xd540cb76,
});
// Pins from the measured all-rays-padded-v1 + composition-v1 source, BEFORE
// namespacing. Original Sun/OD/surface/root functions are never overwritten.
const SKY_CLONES = Object.freeze({
  parentERPDirectionalTrace: 0xbae7d505, globalReliefPointLocalTrace: 0xce791548,
  globalReliefTraceSample: 0xbf21c50d, intersectGlobalReliefDistance: 0xb3525c92,
  intersectGravityBodyDistanceHit: 0x3e6a122c, intersectGravityBody: 0xd540cb76,
});
const SKY_BODY_CALL = '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
const skyName = name => 'solarSkyBody_' + name;
function skyPinned(source, name, expected, functionRange) {
  const r = functionRange(source, name), token = 'fn ' + name + '(';
  if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
    || r.start < 0 || r.end <= r.start || r.end > source.length
    || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(token)
    || source.indexOf(token) !== r.start || source.indexOf(token, r.start + 1) !== -1) {
    throw Error('Sky body directional range drift: ' + name);
  }
  let hash = 2166136261;
  for (const c of r.text) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  if (hash !== expected) throw Error('Sky body directional source drift: ' + name);
  return r;
}
function skyReplace(source, from, to) {
  if (source.split(from).length !== 2) throw Error('Solar parent ERP helper anchor drift');
  return source.replace(from, to);
}
function solarComposedSource(source, functionRange) {
  const blend = applyBlendERPDirectionalSource(source, functionRange);
  const target = skyPinned(blend, 'parentERPDirectionalTrace', 0x20b975e0, functionRange);
  let helper = target.text;
  // Exact archived all-rays-padded-v1 substitutions. The positive-field guard
  // remains; only this cloned camera-body chain uses the enlarged envelope.
  helper = skyReplace(helper,
    '  // Radius envelopes assume an exterior segment before its first root.\n  // Interior/near-band starts retain the original bound instead.',
    '  // Keep the positive-field guard; interior/near-band starts fall back.');
  helper = skyReplace(helper,
    '  // Cost admission only: the old certified trace remains the fallback.\n  if (!(abs(direction.y) < 0.999999) || abs(dot(rd, direction)) > 0.05 * rdLen) { return invalid; }',
    `  if (!(abs(direction.y) < 0.999999)) { return invalid; }
  let currentHeight = globalReliefRadialAltitude(pos);
  if (!(abs(currentHeight) < 1e20 && currentHeight >= globalRelief[4] - 4.0
    && currentHeight <= globalRelief[5] + 4.0)) { return invalid; }`);
  helper = skyReplace(helper,
    '  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.9999;',
    '  let radius = (uGravityBodyRadius() + globalRelief[4] - 4.0) * 0.999;');
  helper = skyReplace(helper,
    '  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.0001;',
    '  let outer = (uGravityBodyRadius() + globalRelief[5] + 4.0) * 1.001;');
  return blend.slice(0, target.start) + helper + blend.slice(target.end);
}

/** Exact port of the measured dry Solar six-clone transform. Only the initial
 * camera-origin bodyBlockRay changes; integral/Sun/surface callers retain their
 * original chain. Empirical margins are not portable f32 or visual validation.
 * The caller may reselect the entry closure after transformation.
 */
function applySolarSkyBodyDirectionalGraph(graph, functionRange) {
  const file = 'specular-solar-lighting.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || graph.manifest.primaryWater !== false
    || graph.manifest.recordType !== 'SpecularCompactPixel' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('Dry SpecularSolarLighting graph required');
  }
  const source = graph.files[file];
  if (source.length > 2 * 1024 * 1024 || typeof functionRange !== 'function' || /\bsolarSkyBody/.test(source)) {
    throw TypeError('Unmodified Solar source and functionRange required');
  }
  let sky;
  for (const [name, expected] of Object.entries(SKY_ORIGINAL)) {
    const r = skyPinned(source, name, expected, functionRange);
    if (name === 'getSkyColorInternal') sky = r;
  }
  if (sky.text.split(SKY_BODY_CALL).length !== 2) throw Error('Sky body directional caller anchor drift');
  const composed = solarComposedSource(source, functionRange), clones = [];
  for (const [name, expected] of Object.entries(SKY_CLONES)) {
    let text = skyPinned(composed, name, expected, functionRange).text;
    for (const dependency of Object.keys(SKY_CLONES)) {
      text = text.replace(new RegExp('\\b' + dependency + '(?=\\s*\\()', 'g'), skyName(dependency));
    }
    clones.push(text);
  }
  const changedSky = sky.text.replace(SKY_BODY_CALL,
    SKY_BODY_CALL.replace('intersectGravityBody(', skyName('intersectGravityBody') + '('));
  const changed = source.slice(0, sky.start) + changedSky + source.slice(sky.end) + '\n\n' + clones.join('\n\n') + '\n';
  return { ...graph, files: { ...graph.files, [file]: changed } };
}

/** Narrow original positive-grazing-v3 parent-only Solar diagnostic. One shared
 * root chain, no blend insertion, expanded envelopes, clones or context flags.
 * All Solar callers see the original guarded helper; this is NOT admission or
 * a guarantee of first-root/tolerance equivalence. No host/default wiring here.
 */
function applySolarParentERPDirectionalGraph(graph, functionRange) {
  const file = 'specular-solar-lighting.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || graph.manifest.primaryWater !== false
    || graph.manifest.recordType !== 'SpecularCompactPixel' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('Dry SpecularSolarLighting graph required');
  }
  if (graph.files[file].length > 2 * 1024 * 1024) throw RangeError('Solar parent source budget');
  return { ...graph, files: { ...graph.files, [file]: applyParentERPDirectionalSource(graph.files[file], functionRange) } };
}

  window.EngineReliefDirectionalBuilder = Object.freeze({
    applySpecularReliefDirectionalGraph,
    applySolarSkyBodyDirectionalGraph,
    applySolarParentERPDirectionalGraph,
    revision: PARENT_ERP_CANDIDATE_REVISION + "+" + BLEND_ERP_CANDIDATE_REVISION,
    revisions: Object.freeze({ parent: PARENT_ERP_CANDIDATE_REVISION, blend: BLEND_ERP_CANDIDATE_REVISION }),
  });
})();
