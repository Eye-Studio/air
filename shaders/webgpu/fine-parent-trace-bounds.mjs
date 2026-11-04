import { FINE_PARENT_TRACE_TAG, FINE_PARENT_TRACE_VERSION, FINE_PARENT_TRACE_WORDS,
  FINE_PARENT_TRACE_DISTANCE_GUARD } from '../../engine/terrain/fine-parent-trace-contract.mjs';

function traceFunction(source) {
  const name = 'fn globalReliefTraceSample(', start = source.indexOf(name);
  if (start < 0 || source.indexOf(name, start + 1) >= 0) throw Error('Unique canonical trace sample required');
  const open = source.indexOf('{', start);
  let depth = 1, end = open + 1;
  for (; open >= 0 && end < source.length && depth; end++) {
    if (source[end] === '{') depth++;
    else if (source[end] === '}') depth--;
  }
  if (open < 0 || depth) throw Error('Incomplete canonical trace sample');
  return { start, end, body: source.slice(start, end) };
}

/** Optional parent-domain routing, after pinned specialization/fusion. */
export function applyFineParentTraceBounds(source, { enabled = false, capability = 'full' } = {}) {
  if (typeof source !== 'string' || typeof enabled !== 'boolean') throw TypeError('Shader source and explicit boolean required');
  if (!enabled) return source;
  if (!['full', 'overview-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(capability)) throw TypeError('Fine parent source capability');
  if (capability === 'overview-v1') return source;
  if (source.includes('fn fineParentDomainTraceSample(')) throw Error('Fine parent bounds already installed');
  const trace = source.includes('fn globalReliefTraceSample(') ? traceFunction(source) : null;
  const { start, end, body } = trace ?? {};
  const anchor = '  return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);';
  if (trace && body.split(anchor).length !== 2) throw Error('Canonical fallback anchor differs');
  const headerAnchor = '  if (parentVersion == 1.0) { return cameraPointer == 0.0 && (version < 3.0 || parentEnd == need + 602u * 602u); }';
  const specialized = capability !== 'full';
  const pointHeaderAnchor = 'if (parentVersion != 1.0 || cameraPointer != 0.0)';
  const pointTailAnchor = '  return parentEnd == need + 602u * 602u;\n}';
  if (specialized ? source.split(pointHeaderAnchor).length !== 2 || source.split(pointTailAnchor).length !== 2
    : source.split(headerAnchor).length !== 2) throw Error('Canonical parent header anchor differs');
  const helper = `// Optional single-v1 fine child root-support sphere; normal/height sampling stays canonical.
fn fineParentDomainTraceSample(pos: vec3f, parentPointer: f32) -> vec4f {
  if (arrayLength(&globalRelief) < 16u) { return vec4f(0.0); }
  if ((globalRelief[0] != 1.0 && globalRelief[0] != 3.0 && globalRelief[0] != 4.0)
      || globalRelief[1] != 1.0 || globalRelief[10] != 602.0) { return vec4f(0.0); }
  if (globalRelief[0] >= 3.0 && globalRelief[u32(globalRelief[15])] != 1.0) { return vec4f(0.0); }
  let offset = globalRelief[9];
  if (!(offset >= 16.0 && offset <= 16777215.0 && offset == floor(offset))) { return vec4f(0.0); }
  let d = u32(offset) + 602u * 602u;
  if (d + ${FINE_PARENT_TRACE_WORDS}u > arrayLength(&globalRelief)) { return vec4f(0.0); }
  if (parentPointer != f32(d)) { return vec4f(0.0); }
  if (globalRelief[d] != ${FINE_PARENT_TRACE_TAG}.0 || globalRelief[d + 1u] != ${FINE_PARENT_TRACE_VERSION}.0) { return vec4f(0.0); }
  let parentL = globalRelief[d + 2u];
  let supportRadius = globalRelief[d + 3u];
  let center = vec3f(globalRelief[d + 4u], globalRelief[d + 5u], globalRelief[d + 6u]);
  let minimumRadius = globalRelief[d + 7u];
  let west = vec2f(globalRelief[d + 8u], globalRelief[d + 9u]);
  let east = vec2f(globalRelief[d + 10u], globalRelief[d + 11u]);
  let southSine = globalRelief[d + 12u];
  let northSine = globalRelief[d + 13u];
  let R = uGravityBodyRadius();
  if (!(R >= 100000.0 && R <= 1099511627776.0 && parentL >= 1.0 && parentL <= globalRelief[6]
      && supportRadius > 0.0 && supportRadius < R && minimumRadius > R * 0.5
      && minimumRadius <= R + globalRelief[4])) { return vec4f(0.0); }
  if (!all(abs(center) <= vec3f(1099511627776.0))) { return vec4f(0.0); }
  if (abs(length(center) - R) > R * 0.00001 + 2.0) { return vec4f(0.0); }
  if (!all(abs(west) <= vec2f(1.0)) || !all(abs(east) <= vec2f(1.0))
      || abs(length(west) - 1.0) > 0.00001 || abs(length(east) - 1.0) > 0.00001
      || !(southSine >= -1.0 && northSine <= 1.0 && southSine <= northSine)
      || globalRelief[d + 14u] != 0.0 || globalRelief[d + 15u] != 0.0) { return vec4f(0.0); }
  let altitude = globalReliefRadialAltitude(pos);
  let radius = R + altitude;
  if (!(radius >= minimumRadius && radius <= 1099511627776.0)) { return vec4f(0.0); }
  let direction = globalReliefDirection(pos);
  let guard = (radius + length(center) + supportRadius) * ${FINE_PARENT_TRACE_DISTANCE_GUARD} + 8.0;
  let sphereDistance = length(direction * radius - center) - supportRadius;
  let horizontal = direction.xz * radius;
  let longitudeDistance = max(-dot(west, horizontal), -dot(east, horizontal));
  let latitudeDistance = radius * 0.5 * max(southSine - direction.y, direction.y - northSine);
  let distance = max(sphereDistance, max(longitudeDistance, latitudeDistance)) - guard;
  if (!(distance > 1.0 && distance < 1e30)) { return vec4f(0.0); }
  let ll = globalReliefLatLon(direction);
  let field = altitude - globalReliefCoarseHeight(ll.x, ll.y);
  if (!(abs(field) <= 1e30)) { return vec4f(0.0); }
  return vec4f(field, parentL, distance, 1.0);
}

`;
  let result = source;
  if (trace) {
  let routed = body.replace(anchor, `  if (globalRelief[0] == 1.0) {
    let parent = fineParentDomainTraceSample(pos, globalRelief[15]);
    if (parent.w > 0.5) { return vec4f(parent.xyz, 0.0); }
  }
${anchor}`);
  const outside = 'return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),\n        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);';
  const directional = `let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
      let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
      let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
      if (localERP.x > 0.0) {
        return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
      }
      return vec4f(parentField, parentBound, distance, 0.0);`;
  const ordinaryCount = routed.split(outside).length - 1;
  const directionalCount = routed.split(directional).length - 1;
  const expected = source.includes('// pointSampleFusion:') ? 2 : 1;
  if (!(ordinaryCount === expected && directionalCount === 0
    || ordinaryCount === 0 && directionalCount === expected
      && source.includes('fn parentERPDirectionalTrace('))) throw Error('Point parent inactive-support anchor differs');
  const inactiveParent = directionalCount ? directional : outside;
  routed = routed.replaceAll(inactiveParent, `let parentDomain = fineParentDomainTraceSample(pos, globalRelief[u32(globalRelief[15]) + 1u]);
      if (parentDomain.w > 0.5) { return vec4f(parentDomain.x, parentDomain.y, min(parentDomain.z, distance), 0.0); }
      ${inactiveParent}`);
  result = source.slice(0, start) + helper + routed + source.slice(end);
  }
  if (specialized) {
    return result.replace(pointHeaderAnchor, 'if (parentVersion != 1.0 || (cameraPointer != 0.0 && globalRelief[9] == 0.0))')
      .replace(pointTailAnchor, `  let fineEnd = need + 602u * 602u;
  return (cameraPointer == 0.0 && parentEnd == fineEnd)
    || (cameraPointer == f32(fineEnd) && parentEnd == fineEnd + ${FINE_PARENT_TRACE_WORDS}u);
}`);
  }
  return result.replace(headerAnchor, `  if (parentVersion == 1.0) {
    let legacy = cameraPointer == 0.0 && (version < 3.0 || parentEnd == need + 602u * 602u);
    // A bad/absent optional trailer falls back to the still-valid canonical heights.
    let hinted = cameraPointer == f32(need + 602u * 602u)
      && (version == 1.0 || parentEnd == need + 602u * 602u + ${FINE_PARENT_TRACE_WORDS}u);
    return legacy || hinted;
  }`);
}
