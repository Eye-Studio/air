// Pure analytic ray interval for floor-clipped mass-cap region.
// Assemble after massCapVolume / massCapReconstruct / massCapSample. No bindings.
// Region: |p-center|<=radius AND p.y>=floorY, closed. Hits need strict enter<exit.
// startsInside uses closed membership plus independent boundary error guards.
// valid=0: nonfinite, zero rd, collapsed [tMin,tMax], proven-inconsistent,
//   or unresolved near-tangency. valid=1 hit=0: proven miss. Measure-zero
//   contacts which cannot be separated from rounding return invalid. Artificial tMin/tMax
//   clips report zero normals. True enter/exit: (p-center)/radius or (0,-1,0).
// Sphere: oc=ro-center, disc=a r^2-|oc x rd|^2, t=-b/a ± sqrt(disc)/a.
// Intended accuracy: |ro|,|center|,|floorY|<=4096, radius in (0,1], 5mm..1m.
const MASS_CAP_RAY_MAX: f32 = 3.4028234663852886e38;
const MASS_CAP_RAY_ULP: f32 = 1.1920928955078125e-7;
const MASS_CAP_RAY_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const MASS_CAP_RAY_LOCAL: f32 = 4096.0;

struct MassCapRayInterval {
  valid: u32,
  hit: u32,
  startsInside: u32,
  _pad: u32,
  enter: f32,
  exit: f32,
  enterNormal: vec3f,
  exitNormal: vec3f,
}

fn massCapRayFinite(x: f32) -> bool { return abs(x) <= MASS_CAP_RAY_MAX; }
fn massCapRayFinite3(v: vec3f) -> bool {
  return massCapRayFinite(v.x) && massCapRayFinite(v.y) && massCapRayFinite(v.z);
}
fn massCapRayOrdinary(x: f32) -> bool {
  return massCapRayFinite(x) && (x == 0.0 || abs(x) >= MASS_CAP_RAY_MIN_NORMAL);
}
fn massCapRayOrdinary3(v: vec3f) -> bool {
  return massCapRayOrdinary(v.x) && massCapRayOrdinary(v.y) && massCapRayOrdinary(v.z);
}
fn massCapRayLocal(v: vec3f) -> bool {
  return massCapRayFinite3(v) && all(abs(v) <= vec3f(MASS_CAP_RAY_LOCAL));
}

fn massCapRayInvalid() -> MassCapRayInterval {
  return MassCapRayInterval(0u, 0u, 0u, 0u, 0.0, 0.0, vec3f(0.0), vec3f(0.0));
}

fn massCapRayMiss(startsInside: u32) -> MassCapRayInterval {
  return MassCapRayInterval(1u, 0u, startsInside, 0u, 0.0, 0.0, vec3f(0.0), vec3f(0.0));
}

fn massCapRayInterval(
  center: vec3f, floorY: f32, radius: f32,
  ro: vec3f, rd: vec3f, tMin: f32, tMax: f32
) -> MassCapRayInterval {
  if (!massCapRayOrdinary3(center) || !massCapRayOrdinary3(ro) || !massCapRayOrdinary3(rd)
    || !massCapRayOrdinary(floorY) || !massCapRayOrdinary(radius)
    || !massCapRayOrdinary(tMin) || !massCapRayOrdinary(tMax)) { return massCapRayInvalid(); }
  if (!massCapRayLocal(center) || !massCapRayLocal(ro) || !massCapRayFinite3(rd)
    || !massCapRayFinite(floorY) || abs(floorY) > MASS_CAP_RAY_LOCAL
    || !massCapRayFinite(radius) || !(radius > 0.0 && radius <= 1.0)
    || !massCapRayFinite(tMin) || !massCapRayFinite(tMax) || !(tMax > tMin)) {
    return massCapRayInvalid();
  }
  let a = dot(rd, rd);
  if (!(a > 0.0) || !massCapRayFinite(a)) { return massCapRayInvalid(); }

  let pMin = ro + rd * tMin;
  if (!massCapRayFinite3(pMin)) { return massCapRayInvalid(); }
  let phi = massCapSample(center, floorY, radius, pMin);
  if (!massCapRayFinite(phi)) { return massCapRayInvalid(); }
  let startsInside = select(0u, 1u, phi >= 0.0);

  let oc = ro - center;
  if (!massCapRayFinite3(oc)) { return massCapRayInvalid(); }
  let travel = rd * tMin;
  let localStart = oc + travel;
  let startSquared = dot(localStart, localStart);
  let radiusSquared = radius * radius;
  let startError = (abs(oc) + 2.0 * abs(travel) + abs(localStart)) * MASS_CAP_RAY_ULP
    + vec3f(4.0 * MASS_CAP_RAY_MIN_NORMAL);
  let startGuard = dot(2.0 * abs(localStart) + startError, startError)
    + 32.0 * MASS_CAP_RAY_ULP * (startSquared + radiusSquared)
    + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(startSquared) || !massCapRayFinite(startGuard)
    || abs(startSquared - radiusSquared) <= startGuard) { return massCapRayInvalid(); }
  var aboveFloor = ro.y >= floorY;
  if (rd.y != 0.0 && tMin != 0.0) {
    let plane = pMin.y - floorY;
    let planeGuard = MASS_CAP_RAY_ULP * (abs(ro.y) + 2.0 * abs(travel.y)
      + 2.0 * abs(pMin.y) + abs(floorY)) + 8.0 * MASS_CAP_RAY_MIN_NORMAL;
    if (abs(plane) <= planeGuard) { return massCapRayInvalid(); }
    aboveFloor = plane > 0.0;
  }
  let certifiedInside = startSquared < radiusSquared && aboveFloor;
  if (certifiedInside != (startsInside == 1u)) { return massCapRayInvalid(); }
  let b = dot(oc, rd);
  let cr = cross(oc, rd);
  let arr = a * radius * radius;
  let cr2 = dot(cr, cr);
  if (!massCapRayFinite(b) || !massCapRayFinite3(cr) || !massCapRayFinite(arr) || !massCapRayFinite(cr2)) {
    return massCapRayInvalid();
  }
  let disc = arr - cr2;
  if (!massCapRayFinite(disc)) { return massCapRayInvalid(); }
  let mag = max(abs(arr), abs(cr2));
  // Cross-product subtraction error depends on its actual products, not on an
  // absolute world-unit epsilon that erases physically small drops.
  let productMag = abs(oc.yzx * rd.zxy) + abs(oc.zxy * rd.yzx);
  let ocError = abs(oc) * MASS_CAP_RAY_ULP + vec3f(MASS_CAP_RAY_MIN_NORMAL);
  let crossError = productMag * (4.0 * MASS_CAP_RAY_ULP)
    + ocError.yzx * abs(rd.zxy) + ocError.zxy * abs(rd.yzx);
  let guard = mag * (32.0 * MASS_CAP_RAY_ULP)
    + dot(2.0 * abs(cr) + crossError, crossError)
    + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!(guard == guard)) { return massCapRayInvalid(); }
  if (disc < -guard) {
    if (startsInside == 1u) { return massCapRayInvalid(); }
    return massCapRayMiss(0u);
  }
  if (!(disc > guard)) { return massCapRayInvalid(); }

  let d = sqrt(disc);
  if (!(d > 0.0) || !massCapRayFinite(d)) { return massCapRayInvalid(); }
  let tMid = -b / a;
  let half = d / a;
  if (!massCapRayFinite(tMid) || !massCapRayFinite(half) || !(half > 0.0)) {
    return massCapRayInvalid();
  }
  let ts = tMid - half;
  let te = tMid + half;
  if (!massCapRayFinite(ts) || !massCapRayFinite(te) || !(ts < te)) {
    return massCapRayInvalid();
  }

  var lo = ts;
  var hi = te;
  var tFloor = 0.0;
  var hasFloor = false;
  if (rd.y == 0.0) {
    if (!(ro.y >= floorY)) {
      if (startsInside == 1u) { return massCapRayInvalid(); }
      return massCapRayMiss(0u);
    }
  } else {
    let floorDelta = floorY - ro.y;
    // Normal inputs can subtract to a subnormal value which some backends flush.
    if (!massCapRayOrdinary(floorDelta) || (floorDelta == 0.0 && floorY != ro.y)) {
      return massCapRayInvalid();
    }
    tFloor = floorDelta / rd.y;
    if (!massCapRayFinite(tFloor)) { return massCapRayInvalid(); }
    hasFloor = true;
    if (rd.y > 0.0) { lo = max(lo, tFloor); } else { hi = min(hi, tFloor); }
  }
  let halfError = max(sqrt(disc + guard) / a - half, half - sqrt(disc - guard) / a);
  let middleError = (dot(abs(oc), abs(rd)) * (8.0 * MASS_CAP_RAY_ULP)
    + dot(ocError, abs(rd))) / a + abs(tMid) * (8.0 * MASS_CAP_RAY_ULP);
  let intervalGuard = halfError + middleError + 8.0 * MASS_CAP_RAY_ULP
    * max(max(abs(ts), abs(te)), abs(tFloor)) + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(intervalGuard)) { return massCapRayInvalid(); }
  if (hi < lo) {
    if (lo - hi <= intervalGuard) { return massCapRayInvalid(); }
    if (startsInside == 1u) { return massCapRayInvalid(); }
    return massCapRayMiss(0u);
  }
  if (!(lo < hi)) { return massCapRayInvalid(); }

  let geomCoversStart = (lo <= tMin) && (tMin <= hi);
  if (geomCoversStart != (startsInside == 1u)) { return massCapRayInvalid(); }

  let enter = max(lo, tMin);
  let exit = min(hi, tMax);
  if (!(enter < exit)) {
    let clipGuard = max(intervalGuard, 8.0 * MASS_CAP_RAY_ULP * max(abs(tMin), abs(tMax)));
    if (enter - exit <= clipGuard) { return massCapRayInvalid(); }
    return massCapRayMiss(startsInside);
  }
  // Positive overlap with a plane/artificial clip can also be created solely by
  // root rounding. Unclipped sphere endpoints share the same midpoint error.
  if ((enter != ts || exit != te) && exit - enter <= 2.0 * intervalGuard) {
    return massCapRayInvalid();
  }

  var enterNormal = vec3f(0.0);
  var exitNormal = vec3f(0.0);
  // Recover normals from the closest approach and chord rather than subtracting
  // large rounded root positions; millimetre drops can be thousands of metres away.
  let closest = cross(rd, cr) / a;
  if (enter != tMin) {
    let fromFloor = hasFloor && rd.y > 0.0 && enter == tFloor;
    let fromSphere = enter == ts;
    if (fromFloor == fromSphere) { return massCapRayInvalid(); }
    if (fromFloor) {
      enterNormal = vec3f(0.0, -1.0, 0.0);
    } else {
      enterNormal = normalize(closest - rd * half);
    }
  }
  if (exit != tMax) {
    let fromFloor = hasFloor && rd.y < 0.0 && exit == tFloor;
    let fromSphere = exit == te;
    if (fromFloor == fromSphere) { return massCapRayInvalid(); }
    if (fromFloor) {
      exitNormal = vec3f(0.0, -1.0, 0.0);
    } else {
      exitNormal = normalize(closest + rd * half);
    }
  }
  if (!massCapRayFinite3(enterNormal) || !massCapRayFinite3(exitNormal)) {
    return massCapRayInvalid();
  }
  if (startsInside == 1u && enter != tMin) { return massCapRayInvalid(); }
  if (startsInside == 0u && enter == tMin) { return massCapRayInvalid(); }
  return MassCapRayInterval(1u, 1u, startsInside, 0u, enter, exit, enterNormal, exitNormal);
}
