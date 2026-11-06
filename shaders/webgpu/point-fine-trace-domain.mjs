import { POINT_FINE_TRACE_DOMAIN_CONTRACT as contract } from '../../engine/terrain/point-fine-trace-contract.mjs';

const marker = '// pointFineParentTraceDomain:v3-owned-tail1\n';
const parent = `      let ll = globalReliefLatLon(globalReliefDirection(pos));
      return vec4f(globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y),
        globalRelief[u32(globalRelief[15]) + 3u], distance, 0.0);`;
const directionalParent = `      let ll = globalReliefLatLon(globalReliefDirection(pos));
      let parentField = globalReliefRadialAltitude(pos) - globalReliefSampleHeight(ll.x, ll.y);
      let parentBound = globalRelief[u32(globalRelief[15]) + 3u];
      let localERP = parentERPDirectionalTrace(pos, rd, ll, parentField, parentBound, tangentSpeed, distance);
      if (localERP.x > 0.0) {
        return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);
      }
      return vec4f(parentField, parentBound, distance, 0.0);`;
const route = `      let domain = pointFineParentTraceDomain(pos, d, distance);
      if (domain.w > 0.5) { return vec4f(domain.xyz, 0.0); }
`;

/** Optional spatial root certificate, not a change to sampled heights/normals. */
export function applyPointFineTraceDomain(source, functionRange, { enabled = false } = {}) {
  if (typeof source !== 'string' || typeof enabled !== 'boolean') throw TypeError('Point fine trace source/boolean');
  if (!enabled) return source;
  if (typeof functionRange !== 'function' || source.includes(marker)
      || source.includes('fn pointFineParentTraceDomain(')) throw Error('Fresh point fine trace source required');
  if (!source.includes('fn globalReliefTraceSample(')) return source;
  if (source.split('fn globalReliefTraceSample(').length !== 2) throw Error('Unique trace function required');
  const range = functionRange(source, 'globalReliefTraceSample');
  if (!range || source.slice(range.start, range.end) !== range.text
      || !range.text.startsWith('fn globalReliefTraceSample(')) throw Error('Unique trace function required');
  const plainCount = range.text.split(parent).length - 1;
  const directionalCount = range.text.split(directionalParent).length - 1;
  const expected = source.includes('// pointSampleFusion:v3-single-invocation\n') ? 2 : 1;
  // Compose with the existing ERP directional route, never replace its fallback.
  if (!((plainCount === expected && directionalCount === 0)
      || (directionalCount === expected && plainCount === 0))) throw Error('Point fine trace parent branch drift');
  const anchor = directionalCount ? directionalParent : parent;
  const helper = createPointFineTraceDomainWGSL();
  return marker + source.slice(0, range.start) + range.text.split(anchor).join(route + anchor)
    + source.slice(range.end) + '\n' + helper;
}

export function createPointFineTraceDomainWGSL() {
  return `
fn pointFineParentTraceDomain(pos: vec3f, d: u32, pointDistance: f32) -> vec4f {
  let size = arrayLength(&globalRelief);
  if (size < 16u || globalRelief[0] != 3.0 || globalRelief[1] != 1.0 || !(pointDistance > 1.0)) { return vec4f(0.0); }
  if (d > size || size - d < 40u || globalRelief[15] != f32(d)) { return vec4f(0.0); }
  if (globalRelief[d] != 1.0 || globalRelief[d + 1u] != 0.0 || globalRelief[d + 2u] != f32(d + 40u)
      || globalRelief[d + 32u] != 1.0 || globalRelief[d + 33u] != 3855.0) { return vec4f(0.0); }
  let w = globalRelief[2]; let h = globalRelief[3];
  if (!(h >= 2.0 && h <= 2160.0 && h == floor(h) && w == 2.0 * h)) { return vec4f(0.0); }
  let fine = 16u + u32(w) * u32(h);
  if (globalRelief[9] != f32(fine) || globalRelief[10] != 602.0 || d != fine + 602u * 602u
      || globalRelief[13] != 0.5 || globalRelief[14] != 10800.0) { return vec4f(0.0); }
  let x = globalRelief[11]; let y = globalRelief[12];
  if (!(x >= 0.0 && x < 72.0 && x == floor(x) && y >= 1.0 && y <= 33.0 && y == floor(y))) { return vec4f(0.0); }
  let pw = globalRelief[d + 11u]; let ph = globalRelief[d + 15u];
  if (!(pw >= 3.0 && pw <= 1025.0 && pw == floor(pw) && ph >= 3.0 && ph <= 1025.0 && ph == floor(ph))) { return vec4f(0.0); }
  let tail = d + 40u + u32(pw) * u32(ph);
  // An explicit current pointer authorizes the trailer; stale capacity never does.
  if (tail > size || size - tail < ${contract.words}u || globalRelief[d + 37u] != f32(tail)
      || globalRelief[d + 38u] != 0.0 || globalRelief[d + 39u] != 0.0) { return vec4f(0.0); }
  if (globalRelief[tail] != ${contract.tag}.0 || globalRelief[tail + 1u] != ${contract.version}.0) { return vec4f(0.0); }
  let parentL = globalRelief[tail + 2u];
  let supportRadius = globalRelief[tail + 3u];
  let center = vec3f(globalRelief[tail + 4u], globalRelief[tail + 5u], globalRelief[tail + 6u]);
  let minimumRadius = globalRelief[tail + 7u];
  let west = vec2f(globalRelief[tail + 8u], globalRelief[tail + 9u]);
  let east = vec2f(globalRelief[tail + 10u], globalRelief[tail + 11u]);
  let south = globalRelief[tail + 12u]; let north = globalRelief[tail + 13u];
  let R = uGravityBodyRadius();
  if (!(R >= 100000.0 && R <= ${contract.maxRadius}.0 && parentL >= 1.0 && parentL <= globalRelief[d + 3u]
      && supportRadius > 0.0 && supportRadius < R && minimumRadius > R * 0.5
      && minimumRadius <= R + globalRelief[4])) { return vec4f(0.0); }
  if (!all(abs(center) <= vec3f(${contract.maxRadius}.0)) || abs(length(center) - R) > R * 0.00001 + 2.0) { return vec4f(0.0); }
  if (!all(abs(west) <= vec2f(1.0)) || !all(abs(east) <= vec2f(1.0))
      || abs(length(west) - 1.0) > 0.00001 || abs(length(east) - 1.0) > 0.00001
      || !(south >= -1.0 && north <= 1.0 && south <= north)
      || globalRelief[tail + 14u] != 0.0 || globalRelief[tail + 15u] != 0.0) { return vec4f(0.0); }
  let altitude = globalReliefRadialAltitude(pos);
  let radius = R + altitude;
  if (!(radius >= minimumRadius && radius <= ${contract.maxRadius}.0)) { return vec4f(0.0); }
  let direction = globalReliefDirection(pos);
  let guard = (radius + length(center) + supportRadius) * ${contract.distanceGuard} + 8.0;
  let sphereDistance = length(direction * radius - center) - supportRadius;
  let horizontal = direction.xz * radius;
  let longitudeDistance = max(-dot(west, horizontal), -dot(east, horizontal));
  let latitudeDistance = radius * 0.5 * max(south - direction.y, direction.y - north);
  let distance = max(sphereDistance, max(longitudeDistance, latitudeDistance)) - guard;
  if (!(distance > 1.0 && distance < 1e30)) { return vec4f(0.0); }
  let ll = globalReliefLatLon(direction);
  let field = altitude - globalReliefCoarseHeight(ll.x, ll.y);
  if (!(abs(field) <= 1e30)) { return vec4f(0.0); }
  // Both domains cap a spatial certificate; point-local direction bounds stay canonical.
  return vec4f(field, parentL, min(distance, pointDistance), 1.0);
}
`;
}
