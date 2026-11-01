/** Requires shared cover iterator and UNMODIFIED intersectGlobalReliefDistance.
 * No masks/normals/materials are changed here. Host source admission is separate.
 * Research COST GATE FAILED ~1.99x baseline; do not install as an optimization.
 */
export function createPlanetSectorRangeConsumerWGSL() {
  return `
fn intersectGlobalReliefSectorDistance(base: u32, ro: vec3f, rd: vec3f,
  bodyRo: vec3f, minT: f32, maxT: f32) -> f32 {
  var ranges: array<vec2f, 32>;
  var count = 0u;
  var cursor = 0u;
  loop {
    let candidate = cubeCoverNextCandidate(base, cursor, bodyRo, rd, minT, maxT);
    if (candidate.status == CUBE_SECTOR_UNKNOWN) {
      return intersectGlobalReliefDistance(ro, rd, minT, maxT);
    }
    if (candidate.status == CUBE_SECTOR_MISS) { break; }
    var low = candidate.enter; var high = candidate.exit;
    var index = 0u;
    loop {
      if (index >= count) { break; }
      let range = ranges[index];
      if (range.y < low || range.x > high) { index++; continue; }
      low = min(low, range.x); high = max(high, range.y);
      count--; ranges[index] = ranges[count]; index = 0u;
    }
    if (count == 32u) { return intersectGlobalReliefDistance(ro, rd, minT, maxT); }
    ranges[count] = vec2f(low, high); count++;
    cursor = candidate.nextNode;
  }
  loop {
    if (count == 0u) { break; }
    var nearest = 0u;
    for (var index = 1u; index < count; index++) {
      if (ranges[index].x < ranges[nearest].x) { nearest = index; }
    }
    let range = ranges[nearest]; count--; ranges[nearest] = ranges[count];
    let root = intersectGlobalReliefDistance(ro, rd, range.x, range.y);
    if (root >= 0.0) { return root; }
  }
  return -1.0;
}
`;
}
