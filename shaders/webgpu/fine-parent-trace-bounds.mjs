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

/** Experimental single-v1 root-domain routing. No bindings or default changes. */
export function applyFineParentTraceBounds(source, { enabled = false } = {}) {
  if (typeof source !== 'string' || typeof enabled !== 'boolean') throw TypeError('Shader source and explicit boolean required');
  if (!enabled) return source;
  if (source.includes('fn fineParentDomainTraceSample(')) throw Error('Fine parent bounds already installed');
  const { start, end, body } = traceFunction(source);
  const anchor = '  return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);';
  if (body.split(anchor).length !== 2) throw Error('Canonical fallback anchor differs');
  const headerAnchor = '  if (parentVersion == 1.0) { return cameraPointer == 0.0 && (version < 3.0 || parentEnd == need + 602u * 602u); }';
  if (source.split(headerAnchor).length !== 2) throw Error('Canonical parent header anchor differs');
  const helper = `// Optional single-v1 fine child root-support sphere; normal/height sampling stays canonical.
fn fineParentDomainTraceSample(pos: vec3f) -> vec4f {
  if (arrayLength(&globalRelief) < 16u) { return vec4f(0.0); }
  if (globalRelief[0] != 1.0 || globalRelief[1] != 1.0 || globalRelief[10] != 602.0) { return vec4f(0.0); }
  let offset = globalRelief[9];
  if (!(offset >= 16.0 && offset <= 16777215.0 && offset == floor(offset))) { return vec4f(0.0); }
  let d = u32(offset) + 602u * 602u;
  if (d + ${FINE_PARENT_TRACE_WORDS}u > arrayLength(&globalRelief)) { return vec4f(0.0); }
  if (globalRelief[15] != f32(d)) { return vec4f(0.0); }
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
  const routed = body.replace(anchor, `  if (globalRelief[0] == 1.0) {
    let parent = fineParentDomainTraceSample(pos);
    if (parent.w > 0.5) { return vec4f(parent.xyz, 0.0); }
  }
${anchor}`);
  const result = source.slice(0, start) + helper + routed + source.slice(end);
  return result.replace(headerAnchor, `  if (parentVersion == 1.0) {
    let legacy = cameraPointer == 0.0 && (version < 3.0 || parentEnd == need + 602u * 602u);
    // A bad/absent optional trailer falls back to the still-valid canonical heights.
    let hinted = version == 1.0 && cameraPointer == f32(need + 602u * 602u);
    return legacy || hinted;
  }`);
}
