import { createPlanetSectorCoverWGSL } from './planet-sector-cover.mjs';

/** Tools-only nearest-root experiment, NOT the closed 32-range collector.
 * Caller owns cubeCoverData declarations and UNMODIFIED canonical root source.
 * Immutable bank/source-height admission, masks and full RHI remain separate.
 * No leaf-range collection/merge/sort, geometry, LOD or root tolerance changes.
 * outgoingOnly opts into analytic cost admission, not a geometry exclusion.
 */
export function createPlanetSectorNearestWGSL({ outgoingOnly = false, ...unsupported } = {}) {
  if (typeof outgoingOnly !== 'boolean' || Object.keys(unsupported).length !== 0) {
    throw new TypeError('Planet sector nearest supports only boolean outgoingOnly');
  }
  return createPlanetSectorCoverWGSL() + `
// Status uses CUBE_SECTOR_*; fallback reports the whole-query root's status.
// visitedNodes counts popped, unpruned nodes; rootQueries includes fallback.
struct PlanetSectorNearestResult {
  t: f32, status: u32, visitedNodes: u32, rootQueries: u32, fallback: u32,
}
struct PlanetSectorNearestEntry { node: u32, enter: f32, }

fn planetSectorNearestFallback(ro: vec3f, rd: vec3f, minT: f32, maxT: f32,
  visited: u32, queries: u32) -> PlanetSectorNearestResult {
  let t = intersectGlobalReliefDistance(ro, rd, minT, maxT);
  var status = CUBE_SECTOR_UNKNOWN;
  if (cubeSectorFinite(t)) {
    status = select(CUBE_SECTOR_MISS, CUBE_SECTOR_INTERVAL, t >= 0.0);
  }
  return PlanetSectorNearestResult(t, status, visited, queries + 1u, 1u);
}

// Only called after the complete header extent has been checked.
fn planetSectorNearestLinkValid(node: u32, limit: u32, sectors: u32, link: vec4u) -> bool {
  if (link.y <= node || link.y > limit || link.z != 1u || link.w != 0u) { return false; }
  if (node == 0u && (link.x != 0xffffffffu || link.y != limit)) { return false; }
  if (link.x != 0xffffffffu) { return link.x < sectors && link.y == node + 1u; }
  return link.y >= node + select(5u, 7u, node == 0u);
}

fn intersectGlobalReliefNearestSector(base: u32, ro: vec3f, rd: vec3f,
  bodyRo: vec3f, minT: f32, maxT: f32) -> PlanetSectorNearestResult {
  var visited = 0u; var queries = 0u;
  let available = arrayLength(&cubeCoverData);
  if (base > available || available - base < 2u || !cubeSectorFinite3(ro)
    || !cubeSectorFinite3(bodyRo) || !cubeSectorFinite3(rd) || all(rd == vec3f(0.0))
    || !cubeSectorFinite(minT) || !cubeSectorFinite(maxT) || minT < 0.0 || maxT < minT
    || any((abs(rd) > vec3f(0.0)) & (abs(rd) < vec3f(1.17549435e-38)))) {
    return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
  }
${outgoingOnly ? `  if (dot(bodyRo, rd) < 0.0) {
    return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
  }
` : ''}  let header = cubeCoverData[base]; let offsets = cubeCoverData[base + 1u];
  if (header.x != 0x43534331u || header.y != 1u || header.z == 0u || header.z > 2048u
    || header.w == 0u || header.w > 512u || offsets.x != 2u
    || offsets.y != 2u + header.z * 3u || offsets.z != offsets.y + header.w * 12u
    || offsets.z > available - base || offsets.w != 0u) {
    return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
  }
  var stack: array<PlanetSectorNearestEntry, 128>;
  stack[0] = PlanetSectorNearestEntry(0u, minT);
  var size = 1u; var best = maxT; var hit = false;
  loop {
    if (size == 0u) { break; }
    size--; let entry = stack[size];
    if (entry.enter > best) { continue; }
    if (entry.node >= header.z || visited >= 2048u) {
      return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
    }
    visited++;
    let address = base + 2u + entry.node * 3u;
    let link = cubeCoverData[address + 2u];
    if (!planetSectorNearestLinkValid(entry.node, header.z, header.w, link)) {
      return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
    }
    // Non-root entries already passed their AABB test before being pushed.
    if (entry.node == 0u) {
      let bounds = cubeCoverBounds(bitcast<vec4f>(cubeCoverData[address]),
        bitcast<vec4f>(cubeCoverData[address + 1u]), bodyRo, rd, minT, best);
      if (bounds.status == CUBE_SECTOR_UNKNOWN) {
        return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
      }
      if (bounds.status == CUBE_SECTOR_MISS) { continue; }
    }
    if (link.x != 0xffffffffu) {
      let first = base + offsets.y + link.x * 12u;
      var sector: CubeSphereSectorGpu;
      sector.boundsMin = bitcast<vec4f>(cubeCoverData[first]);
      sector.boundsMax = bitcast<vec4f>(cubeCoverData[first + 1u]);
      for (var i = 0u; i < 5u; i++) {
        sector.planes[i] = bitcast<vec4f>(cubeCoverData[first + 2u + i]);
        sector.errors[i] = bitcast<vec4f>(cubeCoverData[first + 7u + i]);
      }
      let interval = intersectCubeSphereSectorGpu(sector, bodyRo, rd, minT, best);
      if (interval.status == CUBE_SECTOR_UNKNOWN) {
        return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
      }
      if (interval.status == CUBE_SECTOR_MISS) { continue; }
      let end = min(interval.exit, best);
      let root = intersectGlobalReliefDistance(ro, rd, interval.enter, end);
      queries++;
      if (!cubeSectorFinite(root) || (root >= 0.0 && (root < interval.enter || root > end))) {
        return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
      }
      if (root >= 0.0) { best = min(best, root); hit = true; }
      continue;
    }
    var children: array<PlanetSectorNearestEntry, 6>;
    var count = 0u; var child = entry.node + 1u; var childCount = 0u;
    let capacity = select(4u, 6u, entry.node == 0u);
    loop {
      if (child == link.y) { break; }
      if (child >= link.y || childCount >= capacity) {
        return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
      }
      let at = base + 2u + child * 3u;
      let childLink = cubeCoverData[at + 2u];
      if (!planetSectorNearestLinkValid(child, header.z, header.w, childLink)
        || childLink.y > link.y) {
        return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
      }
      let interval = cubeCoverBounds(bitcast<vec4f>(cubeCoverData[at]),
        bitcast<vec4f>(cubeCoverData[at + 1u]), bodyRo, rd, minT, best);
      if (interval.status == CUBE_SECTOR_UNKNOWN) {
        return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
      }
      if (interval.status == CUBE_SECTOR_INTERVAL) {
        var slot = count;
        loop {
          if (slot == 0u) { break; }
          if (children[slot - 1u].enter <= interval.enter) { break; }
          children[slot] = children[slot - 1u]; slot--;
        }
        children[slot] = PlanetSectorNearestEntry(child, interval.enter); count++;
      }
      childCount++; child = childLink.y;
    }
    if (childCount != capacity || count > 128u - size) {
      return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
    }
    // Reverse the local sibling order so LIFO visits the nearest bound first.
    for (var i = count; i > 0u; i--) { stack[size] = children[i - 1u]; size++; }
  }
  return PlanetSectorNearestResult(select(-1.0, best, hit),
    select(CUBE_SECTOR_MISS, CUBE_SECTOR_INTERVAL, hit), visited, queries, 0u);
}
`;
}
