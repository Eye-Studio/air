/** Shared WebGPU/wgpu broadphase. A candidate range is NOT a surface hit.
 * Curved AABBs and translated angular planes avoid planar chord authority and
 * unstable planet-scale f32 sphere subtraction. Canonical radial roots still
 * belong to the world surface query after this conservative broadphase.
 */
export function createCubeSphereSectorWGSL() {
  return `
struct CubeSphereSectorGpu {
  boundsMin: vec4f,
  boundsMax: vec4f,
  planes: array<vec4f, 5>,
  errors: array<vec4f, 5>,
}
struct CubeSectorInterval {
  enter: f32,
  exit: f32,
  status: u32,
}
const CUBE_SECTOR_MISS: u32 = 0u;
const CUBE_SECTOR_INTERVAL: u32 = 1u;
const CUBE_SECTOR_UNKNOWN: u32 = 2u;
const CUBE_SECTOR_GAMMA: f32 = 0.000003814697265625;

fn cubeSectorFinite(value: f32) -> bool {
  return (bitcast<u32>(value) & 0x7f800000u) != 0x7f800000u;
}
fn cubeSectorFinite3(value: vec3f) -> bool {
  return all((bitcast<vec3u>(value) & vec3u(0x7f800000u)) != vec3u(0x7f800000u));
}
fn cubeSectorFinite4(value: vec4f) -> bool {
  return all((bitcast<vec4u>(value) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
}

fn intersectCubeSphereSectorGpu(sector: CubeSphereSectorGpu, ro: vec3f, rd: vec3f,
  minT: f32, maxT: f32) -> CubeSectorInterval {
  let miss = CubeSectorInterval(0.0, 0.0, CUBE_SECTOR_MISS);
  if (!cubeSectorFinite(minT) || !cubeSectorFinite(maxT) || minT < 0.0 || maxT < minT) {
    return CubeSectorInterval(0.0, 0.0, CUBE_SECTOR_UNKNOWN);
  }
  let unknown = CubeSectorInterval(minT, maxT, CUBE_SECTOR_UNKNOWN);
  if (!cubeSectorFinite3(ro) || !cubeSectorFinite3(rd) || all(rd == vec3f(0.0))) { return unknown; }
  if (any((abs(rd) > vec3f(0.0)) & (abs(rd) < vec3f(1.17549435e-38)))) { return unknown; }
  if (!cubeSectorFinite4(sector.boundsMin) || !cubeSectorFinite4(sector.boundsMax)
    || sector.boundsMin.w != 1.0 || sector.boundsMax.w != 1.0
    || any(sector.boundsMin.xyz > sector.boundsMax.xyz)) { return unknown; }
  for (var planeIndex = 0u; planeIndex < 5u; planeIndex++) {
    let p = sector.planes[planeIndex];
    let e = sector.errors[planeIndex];
    if (!cubeSectorFinite4(p) || !cubeSectorFinite4(e) || any(e < vec4f(0.0))
      || all(p.xyz == vec3f(0.0))) { return unknown; }
  }
  var enter = minT;
  var exit = maxT;
  for (var axis = 0u; axis < 3u; axis++) {
    let padding = CUBE_SECTOR_GAMMA * (max(abs(sector.boundsMin[axis]), abs(sector.boundsMax[axis])) + abs(ro[axis]) + 1.0);
    let low = sector.boundsMin[axis] - padding;
    let high = sector.boundsMax[axis] + padding;
    if (!cubeSectorFinite(low) || !cubeSectorFinite(high)) { return unknown; }
    if (rd[axis] == 0.0) {
      if (ro[axis] < low || ro[axis] > high) { return miss; }
      continue;
    }
    let a = (low - ro[axis]) / rd[axis];
    let b = (high - ro[axis]) / rd[axis];
    if (!cubeSectorFinite(a) || !cubeSectorFinite(b)) { return unknown; }
    let rounding = CUBE_SECTOR_GAMMA * (max(abs(a), abs(b)) + 1.0);
    enter = max(enter, min(a, b) - rounding);
    exit = min(exit, max(a, b) + rounding);
    if (enter > exit) { return miss; }
  }
  let reach = max(abs(enter), abs(exit));
  for (var planeIndex = 0u; planeIndex < 5u; planeIndex++) {
    let p = sector.planes[planeIndex];
    let e = sector.errors[planeIndex];
    let offset = dot(p.xyz, ro) + p.w;
    let rate = dot(p.xyz, rd);
    let sourceError = e.w + dot(e.xyz, abs(ro)) + reach * dot(e.xyz, abs(rd));
    let arithmeticError = CUBE_SECTOR_GAMMA * (abs(p.w) + dot(abs(p.xyz), abs(ro))
      + reach * dot(abs(p.xyz), abs(rd)) + 1.0);
    let padded = offset + sourceError + arithmeticError;
    if (!cubeSectorFinite(padded) || !cubeSectorFinite(rate)) { return unknown; }
    if (rate == 0.0) { if (padded < 0.0) { return miss; } continue; }
    let boundary = -padded / rate;
    if (!cubeSectorFinite(boundary)) { return unknown; }
    let rounding = CUBE_SECTOR_GAMMA * (abs(boundary) + 1.0);
    if (rate > 0.0) { enter = max(enter, boundary - rounding); }
    else { exit = min(exit, boundary + rounding); }
    if (enter > exit) { return miss; }
  }
  return CubeSectorInterval(enter, exit, CUBE_SECTOR_INTERVAL);
}
`;
}
