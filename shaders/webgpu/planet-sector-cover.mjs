import { createCubeSphereSectorWGSL } from './cube-sphere-sector.mjs';

/** Host supplies `cubeCoverData: array<vec4u>` in an existing owned storage bank.
 * Returns one leaf range at a time in tree order, NOT sorted surface hits.
 */
export function createPlanetSectorCoverWGSL() {
  return createCubeSphereSectorWGSL() + `
struct CubeCoverCandidate {
  enter: f32, exit: f32, status: u32, nextNode: u32,
  sectorIndex: u32, visitedNodes: u32,
}
fn cubeCoverBounds(low: vec4f, high: vec4f, ro: vec3f, rd: vec3f,
  minT: f32, maxT: f32) -> CubeSectorInterval {
  let unknown = CubeSectorInterval(minT, maxT, CUBE_SECTOR_UNKNOWN);
  if (!cubeSectorFinite4(low) || !cubeSectorFinite4(high) || low.w != 1.0 || high.w != 1.0
    || any(low.xyz > high.xyz)) { return unknown; }
  var enter = minT; var exit = maxT;
  for (var axis = 0u; axis < 3u; axis++) {
    let padding = CUBE_SECTOR_GAMMA * (max(abs(low[axis]), abs(high[axis])) + abs(ro[axis]) + 1.0);
    let aLow = low[axis] - padding; let aHigh = high[axis] + padding;
    if (!cubeSectorFinite(aLow) || !cubeSectorFinite(aHigh)) { return unknown; }
    if (rd[axis] == 0.0) {
      if (ro[axis] < aLow || ro[axis] > aHigh) { return CubeSectorInterval(0.0, 0.0, CUBE_SECTOR_MISS); }
      continue;
    }
    let a = (aLow - ro[axis]) / rd[axis]; let b = (aHigh - ro[axis]) / rd[axis];
    if (!cubeSectorFinite(a) || !cubeSectorFinite(b)) { return unknown; }
    let rounding = CUBE_SECTOR_GAMMA * (max(abs(a), abs(b)) + 1.0);
    enter = max(enter, min(a, b) - rounding); exit = min(exit, max(a, b) + rounding);
    if (enter > exit) { return CubeSectorInterval(0.0, 0.0, CUBE_SECTOR_MISS); }
  }
  return CubeSectorInterval(enter, exit, CUBE_SECTOR_INTERVAL);
}
fn cubeCoverNextCandidate(base: u32, startNode: u32, ro: vec3f, rd: vec3f,
  minT: f32, maxT: f32) -> CubeCoverCandidate {
  let unknown = CubeCoverCandidate(minT, maxT, CUBE_SECTOR_UNKNOWN, 0xffffffffu, 0xffffffffu, 0u);
  let available = arrayLength(&cubeCoverData);
  if (base > available || available - base < 2u || !cubeSectorFinite3(ro) || !cubeSectorFinite3(rd)
    || all(rd == vec3f(0.0)) || !cubeSectorFinite(minT) || !cubeSectorFinite(maxT)
    || minT < 0.0 || maxT < minT
    || any((abs(rd) > vec3f(0.0)) & (abs(rd) < vec3f(1.17549435e-38)))) { return unknown; }
  let header = cubeCoverData[base]; let offsets = cubeCoverData[base + 1u];
  if (header.x != 0x43534331u || header.y != 1u || header.z == 0u || header.z > 2048u
    || header.w == 0u || header.w > 512u || offsets.x != 2u
    || offsets.y != 2u + header.z * 3u || offsets.z != offsets.y + header.w * 12u
    || offsets.z > available - base || offsets.w != 0u || startNode > header.z) { return unknown; }
  var at = startNode; var visited = 0u;
  loop {
    if (at >= header.z) { break; }
    visited++;
    let address = base + 2u + at * 3u;
    let link = cubeCoverData[address + 2u];
    if (link.y <= at || link.y > header.z || link.z != 1u || link.w != 0u
      || (link.x != 0xffffffffu && (link.x >= header.w || link.y != at + 1u))
      || (link.x == 0xffffffffu && link.y < at + select(5u, 7u, at == 0u))
      || (at == 0u && (link.y != header.z || link.x != 0xffffffffu))) { return unknown; }
    let bounds = cubeCoverBounds(bitcast<vec4f>(cubeCoverData[address]),
      bitcast<vec4f>(cubeCoverData[address + 1u]), ro, rd, minT, maxT);
    if (bounds.status == CUBE_SECTOR_UNKNOWN) { return unknown; }
    if (bounds.status == CUBE_SECTOR_MISS) { at = link.y; continue; }
    if (link.x == 0xffffffffu) { at++; continue; }
    let first = base + offsets.y + link.x * 12u;
    var sector: CubeSphereSectorGpu;
    sector.boundsMin = bitcast<vec4f>(cubeCoverData[first]);
    sector.boundsMax = bitcast<vec4f>(cubeCoverData[first + 1u]);
    for (var i = 0u; i < 5u; i++) {
      sector.planes[i] = bitcast<vec4f>(cubeCoverData[first + 2u + i]);
      sector.errors[i] = bitcast<vec4f>(cubeCoverData[first + 7u + i]);
    }
    let interval = intersectCubeSphereSectorGpu(sector, ro, rd, minT, maxT);
    if (interval.status == CUBE_SECTOR_UNKNOWN) { return unknown; }
    at++;
    if (interval.status == CUBE_SECTOR_INTERVAL) {
      return CubeCoverCandidate(interval.enter, interval.exit, interval.status, at, link.x, visited);
    }
  }
  return CubeCoverCandidate(0.0, 0.0, CUBE_SECTOR_MISS, header.z, 0xffffffffu, visited);
}
`;
}
