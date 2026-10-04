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
  if (!(disc > guard)) {
    if(startsInside==0u && massCapRayCompensatedMiss(center,radius,ro,rd)){return massCapRayMiss(0u);}
    return massCapRayInvalid();
  }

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

fn massCapRayAligned(n: vec3f, expected: vec3f) -> bool {
  if (!massCapRayOrdinary3(n) || !massCapRayOrdinary3(expected)) { return false; }
  let n2 = dot(n, n);
  let e2 = dot(expected, expected);
  if (!(n2 > 0.0) || !(e2 > 0.0) || !massCapRayFinite(n2) || !massCapRayFinite(e2)) { return false; }
  if (abs(n2 - 1.0) > 32.0 * MASS_CAP_RAY_ULP) { return false; }
  let cr = cross(n, expected);
  let cr2 = dot(cr, cr);
  let side = dot(n, expected);
  if (!massCapRayFinite3(cr) || !massCapRayFinite(cr2) || !massCapRayFinite(side)) { return false; }
  let productMag = abs(n.yzx * expected.zxy) + abs(n.zxy * expected.yzx);
  let nError = abs(n) * MASS_CAP_RAY_ULP + vec3f(MASS_CAP_RAY_MIN_NORMAL);
  let eError = abs(expected) * MASS_CAP_RAY_ULP + vec3f(MASS_CAP_RAY_MIN_NORMAL);
  let crossError = productMag * (4.0 * MASS_CAP_RAY_ULP)
    + nError.yzx * abs(expected.zxy) + nError.zxy * abs(expected.yzx)
    + eError.yzx * abs(n.zxy) + eError.zxy * abs(n.yzx);
  let mag = n2 * e2;
  // Authentication bounds cross error itself, not sqrt(ULP) angular deviations.
  let guard = 16.0 * dot(crossError, crossError) + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(guard) || !massCapRayFinite(mag)) { return false; }
  if (!(cr2 <= guard) || !(side > 0.0)) { return false; }
  let sideGuard = 32.0 * MASS_CAP_RAY_ULP * mag + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  return massCapRayFinite(sideGuard) && (side * side + sideGuard >= mag);
}

struct MassCapRayChord {
  valid: u32,
  a: f32,
  b: f32,
  disc: f32,
  discGuard: f32,
  tMid: f32,
  half: f32,
  ts: f32,
  te: f32,
  intervalGuard: f32,
  closest: vec3f,
}

// High/low arithmetic retains radial normalization through near-horizontal floor clips.
fn massCapRayPairAdd(a:vec2f,b:vec2f)->vec2f{
  let s=a.x+b.x;let v=s-a.x;
  let e=(a.x-(s-v))+(b.x-v)+a.y+b.y;
  let hi=s+e;return vec2f(hi,e-(hi-s));
}
fn massCapRayPairProduct(a:f32,b:f32)->vec2f{
  let ca=4097.0*a;let cb=4097.0*b;
  let ah=ca-(ca-a);let bh=cb-(cb-b);let al=a-ah;let bl=b-bh;
  let p=a*b;let e=((ah*bh-p)+ah*bl+al*bh)+al*bl;
  return vec2f(p,e);
}
fn massCapRayPairScale(a:vec2f,b:f32)->vec2f{
  return massCapRayPairAdd(massCapRayPairProduct(a.x,b),vec2f(a.y*b,0.0));
}
fn massCapRayPairMultiply(a:vec2f,b:vec2f)->vec2f{
  return massCapRayPairAdd(massCapRayPairScale(a,b.x),massCapRayPairScale(a,b.y));
}
fn massCapRayCompensationBand(v:vec3f)->bool{
  return massCapRayFinite3(v)&&all(abs(v)<=vec3f(4096.0))
    &&all((v==vec3f(0.0))|(abs(v)>=vec3f(1.0e-4)));
}
fn massCapRayCompensatedMiss(center:vec3f,radius:f32,ro:vec3f,rd:vec3f)->bool{
  // Conditional compensated MISS refinement, tested on the current GPU backend.
  // Portable pair-arithmetic/error proof remains open; uncertain hits still reject.
  if(!massCapRayCompensationBand(center)||!massCapRayCompensationBand(ro)
    ||!massCapRayCompensationBand(rd)||!(radius>=1.0e-4&&radius<=1.0)){return false;}
  let x=massCapRayPairAdd(vec2f(ro.x,0.0),vec2f(-center.x,0.0));
  let y=massCapRayPairAdd(vec2f(ro.y,0.0),vec2f(-center.y,0.0));
  let z=massCapRayPairAdd(vec2f(ro.z,0.0),vec2f(-center.z,0.0));
  let cx=massCapRayPairAdd(massCapRayPairScale(y,rd.z),-massCapRayPairScale(z,rd.y));
  let cy=massCapRayPairAdd(massCapRayPairScale(z,rd.x),-massCapRayPairScale(x,rd.z));
  let cz=massCapRayPairAdd(massCapRayPairScale(x,rd.y),-massCapRayPairScale(y,rd.x));
  let squaredCross=massCapRayPairAdd(massCapRayPairAdd(massCapRayPairMultiply(cx,cx),
    massCapRayPairMultiply(cy,cy)),massCapRayPairMultiply(cz,cz));
  let a=massCapRayPairAdd(massCapRayPairAdd(massCapRayPairProduct(rd.x,rd.x),
    massCapRayPairProduct(rd.y,rd.y)),massCapRayPairProduct(rd.z,rd.z));
  let arr=massCapRayPairMultiply(a,massCapRayPairProduct(radius,radius));
  let result=massCapRayPairAdd(arr,-squaredCross);
  let products=dot(abs(ro-center),abs(rd));
  let magnitude=products*products+dot(rd,rd)*radius*radius;
  let allowance=256.0*MASS_CAP_RAY_ULP*MASS_CAP_RAY_ULP*magnitude+1.0e-35;
  let residual=result.x+result.y;
  return massCapRayFinite(residual)&&massCapRayFinite(allowance)&&residual < -allowance;
}
fn massCapRayFloorFromRadial(oc:vec3f,radius:f32,localFloor:f32,dy:f32)->vec2f{
  let exponent=(bitcast<u32>(radius)>>23u)&255u;
  if(exponent==0u||abs(dy)<9.094947017729282e-13){return vec2f(0.0);}
  // Exact power-of-two scaling keeps Dekker residuals out of the FTZ range.
  let scale=bitcast<f32>((254u-exponent)<<23u);
  let local=oc*scale;let floor=localFloor*scale;let r=radius*scale;
  let squared=massCapRayPairAdd(massCapRayPairAdd(massCapRayPairProduct(local.x,local.x),
    massCapRayPairProduct(local.y,local.y)),massCapRayPairProduct(local.z,local.z));
  let root=sqrt(squared.x);
  let residual=massCapRayPairAdd(squared,-massCapRayPairProduct(root,root));
  let lengthPair=massCapRayPairAdd(vec2f(root,0.0),vec2f((residual.x+residual.y)/(2.0*root),0.0));
  let numerator=massCapRayPairAdd(massCapRayPairScale(lengthPair,floor),
    -massCapRayPairProduct(local.y,r));
  let denominator=massCapRayPairScale(lengthPair,dy);
  let first=numerator.x/denominator.x;
  let remainder=massCapRayPairAdd(numerator,-massCapRayPairScale(denominator,first));
  let value=(first+(remainder.x+remainder.y)/denominator.x)/scale;
  return vec2f(value,select(0.0,1.0,massCapRayFinite(value)));
}

fn massCapRaySphereChord(oc: vec3f, rd: vec3f, radius: f32) -> MassCapRayChord {
  let none = MassCapRayChord(0u, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, vec3f(0.0));
  let a = dot(rd, rd);
  if (!(a > 0.0) || !massCapRayFinite(a) || !massCapRayFinite3(oc)) { return none; }
  let b = dot(oc, rd);
  let cr = cross(oc, rd);
  let arr = a * radius * radius;
  let cr2 = dot(cr, cr);
  if (!massCapRayFinite(b) || !massCapRayFinite3(cr) || !massCapRayFinite(arr) || !massCapRayFinite(cr2)) {
    return none;
  }
  let disc = arr - cr2;
  if (!massCapRayFinite(disc)) { return none; }
  let mag = max(abs(arr), abs(cr2));
  let productMag = abs(oc.yzx * rd.zxy) + abs(oc.zxy * rd.yzx);
  let ocError = abs(oc) * MASS_CAP_RAY_ULP + vec3f(MASS_CAP_RAY_MIN_NORMAL);
  let crossError = productMag * (4.0 * MASS_CAP_RAY_ULP)
    + ocError.yzx * abs(rd.zxy) + ocError.zxy * abs(rd.yzx);
  let discGuard = mag * (32.0 * MASS_CAP_RAY_ULP)
    + dot(2.0 * abs(cr) + crossError, crossError)
    + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!(discGuard == discGuard) || !(disc > discGuard)) { return none; }
  let d = sqrt(disc);
  if (!(d > 0.0) || !massCapRayFinite(d)) { return none; }
  let tMid = -b / a;
  let half = d / a;
  if (!massCapRayFinite(tMid) || !massCapRayFinite(half) || !(half > 0.0)) { return none; }
  let ts = tMid - half;
  let te = tMid + half;
  if (!massCapRayFinite(ts) || !massCapRayFinite(te) || !(ts < te)) { return none; }
  let closest = cross(rd, cr) / a;
  if (!massCapRayFinite3(closest)) { return none; }
  let halfError = max(sqrt(disc + discGuard) / a - half, half - sqrt(disc - discGuard) / a);
  let middleError = (dot(abs(oc), abs(rd)) * (8.0 * MASS_CAP_RAY_ULP)
    + dot(ocError, abs(rd))) / a + abs(tMid) * (8.0 * MASS_CAP_RAY_ULP);
  let intervalGuard = halfError + middleError + 8.0 * MASS_CAP_RAY_ULP
    * max(abs(ts), abs(te)) + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(halfError) || !massCapRayFinite(middleError) || !massCapRayFinite(intervalGuard)) {
    return none;
  }
  return MassCapRayChord(1u, a, b, disc, discGuard, tMid, half, ts, te, intervalGuard, closest);
}

// Self-continuation from an authenticated cap face at t=0. No origin bias.
// startsInside is the water side along rd after that face. Own face is not rehit.
// Sphere vs floor are distinct; rim/tangent/unresolved/bad normals return valid=0.
// Sphere path snaps radially onto this sphere only and uses tOpposite=-2 dot(oc,rd)/a.
fn massCapRayIntervalFromBoundary(
  center: vec3f, floorY: f32, radius: f32,
  ro: vec3f, rd: vec3f, boundaryNormal: vec3f
) -> MassCapRayInterval {
  if (!massCapRayOrdinary3(center) || !massCapRayOrdinary3(ro) || !massCapRayOrdinary3(rd)
    || !massCapRayOrdinary3(boundaryNormal) || !massCapRayOrdinary(floorY) || !massCapRayOrdinary(radius)) {
    return massCapRayInvalid();
  }
  if (!massCapRayLocal(center) || !massCapRayLocal(ro) || !massCapRayFinite3(rd)
    || !massCapRayFinite3(boundaryNormal) || !massCapRayFinite(floorY) || abs(floorY) > MASS_CAP_RAY_LOCAL
    || !massCapRayFinite(radius) || !(radius > 0.0 && radius <= 1.0)) {
    return massCapRayInvalid();
  }
  let a = dot(rd, rd);
  if (!(a > 0.0) || !massCapRayFinite(a)) { return massCapRayInvalid(); }

  let oc = ro - center;
  if (!massCapRayFinite3(oc)) { return massCapRayInvalid(); }
  let startSquared = dot(oc, oc);
  let radiusSquared = radius * radius;
  let startError = (2.0 * abs(oc)) * MASS_CAP_RAY_ULP + vec3f(4.0 * MASS_CAP_RAY_MIN_NORMAL);
  let startGuard = dot(2.0 * abs(oc) + startError, startError)
    + 32.0 * MASS_CAP_RAY_ULP * (startSquared + radiusSquared)
    + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(startSquared) || !massCapRayFinite(radiusSquared) || !massCapRayFinite(startGuard)) {
    return massCapRayInvalid();
  }
  let onSphere = abs(startSquared - radiusSquared) <= startGuard;

  let floorDelta = floorY - ro.y;
  let planeGuard = MASS_CAP_RAY_ULP * (abs(ro.y) + 2.0 * abs(ro.y) + abs(floorY))
    + 8.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(planeGuard)) { return massCapRayInvalid(); }
  if (abs(floorDelta) <= planeGuard) {
    if (!massCapRayOrdinary(floorDelta) || (floorDelta == 0.0 && floorY != ro.y)) {
      return massCapRayInvalid();
    }
  }
  let onFloor = abs(floorDelta) <= planeGuard && massCapRayOrdinary(floorDelta)
    && (floorDelta != 0.0 || floorY == ro.y);
  if (onFloor && onSphere) { return massCapRayInvalid(); }
  if (!onFloor && !onSphere) { return massCapRayInvalid(); }

  if (onFloor) {
    if (!massCapRayAligned(boundaryNormal, vec3f(0.0, -1.0, 0.0))) { return massCapRayInvalid(); }
    let ny2 = rd.y * rd.y;
    let nyGuard = 32.0 * MASS_CAP_RAY_ULP * a + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
    if (!massCapRayOrdinary(rd.y) || !massCapRayFinite(nyGuard) || !(ny2 > nyGuard)) {
      return massCapRayInvalid();
    }
    let ocSnap = vec3f(ro.x, floorY, ro.z) - center;
    if (!massCapRayFinite3(ocSnap)) { return massCapRayInvalid(); }
    let snapSquared = dot(ocSnap, ocSnap);
    let snapError = (2.0 * abs(ocSnap)) * MASS_CAP_RAY_ULP + vec3f(4.0 * MASS_CAP_RAY_MIN_NORMAL);
    let snapGuard = dot(2.0 * abs(ocSnap) + snapError, snapError)
      + 32.0 * MASS_CAP_RAY_ULP * (snapSquared + radiusSquared)
      + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
    if (!massCapRayFinite(snapSquared) || !massCapRayFinite(snapGuard)
      || abs(snapSquared - radiusSquared) <= snapGuard || !(snapSquared < radiusSquared)) {
      return massCapRayInvalid();
    }
    if (!(rd.y > 0.0)) { return massCapRayMiss(0u); }
    let chord = massCapRaySphereChord(ocSnap, rd, radius);
    if (chord.valid != 1u) { return massCapRayInvalid(); }
    if (!(chord.ts < -chord.intervalGuard) || !(chord.te > chord.intervalGuard)) {
      return massCapRayInvalid();
    }
    let exitNormal = normalize(chord.closest + rd * chord.half);
    if (!massCapRayFinite3(exitNormal) || !(length(exitNormal) > 0.0)) { return massCapRayInvalid(); }
    return MassCapRayInterval(1u, 1u, 1u, 0u, 0.0, chord.te, vec3f(0.0), exitNormal);
  }

  if (!massCapRayAligned(boundaryNormal, oc)) { return massCapRayInvalid(); }
  let len = sqrt(startSquared);
  if (!(len > 0.0) || !massCapRayFinite(len)) { return massCapRayInvalid(); }
  let ocSnap = oc * (radius / len);
  if (!massCapRayFinite3(ocSnap)) { return massCapRayInvalid(); }
  let snapSquared = dot(ocSnap, ocSnap);
  let snapError = (2.0 * abs(ocSnap)) * MASS_CAP_RAY_ULP + vec3f(4.0 * MASS_CAP_RAY_MIN_NORMAL);
  let snapGuard = dot(2.0 * abs(ocSnap) + snapError, snapError)
    + 32.0 * MASS_CAP_RAY_ULP * (snapSquared + radiusSquared)
    + 16.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(snapSquared) || !massCapRayFinite(snapGuard)
    || abs(snapSquared - radiusSquared) > snapGuard) {
    return massCapRayInvalid();
  }
  let localFloor = floorY - center.y;
  if (!massCapRayOrdinary(localFloor) || (localFloor == 0.0 && floorY != center.y)) { return massCapRayInvalid(); }
  let snapPlane = ocSnap.y - localFloor;
  let snapPlaneGuard = MASS_CAP_RAY_ULP * (abs(localFloor) + 4.0 * abs(ocSnap.y))
    + 8.0 * MASS_CAP_RAY_MIN_NORMAL;
  if (!massCapRayFinite(snapPlane) || !massCapRayFinite(snapPlaneGuard)
    || abs(snapPlane) <= snapPlaneGuard || !(snapPlane > 0.0)) {
    return massCapRayInvalid();
  }
  let chord = massCapRaySphereChord(ocSnap, rd, radius);
  if (chord.valid != 1u) { return massCapRayInvalid(); }
  let tOpposite = -2.0 * chord.b / chord.a;
  if (!massCapRayFinite(tOpposite)) { return massCapRayInvalid(); }
  let oppositeGuard = chord.intervalGuard + 8.0 * MASS_CAP_RAY_ULP * abs(tOpposite);
  if (!massCapRayFinite(oppositeGuard)) { return massCapRayInvalid(); }
  let inward = chord.b < 0.0;
  if (inward) {
    if (!(tOpposite > oppositeGuard) || abs(chord.ts) > oppositeGuard
      || abs(chord.te - tOpposite) > oppositeGuard) {
      return massCapRayInvalid();
    }
  } else {
    if (!(tOpposite < -oppositeGuard) || abs(chord.te) > oppositeGuard
      || abs(chord.ts - tOpposite) > oppositeGuard) {
      return massCapRayInvalid();
    }
    return massCapRayMiss(0u);
  }

  var exit = tOpposite;
  var exitNormal = normalize(chord.closest + rd * chord.half);
  var fromFloor = false;
  if (rd.y != 0.0) {
    let snapFloorDelta = localFloor - ocSnap.y;
    if (!massCapRayOrdinary(snapFloorDelta) || (snapFloorDelta == 0.0 && localFloor != ocSnap.y)) {
      return massCapRayInvalid();
    }
    let floorRoot = massCapRayFloorFromRadial(oc,radius,localFloor,rd.y);
    if(floorRoot.y!=1.0){return massCapRayInvalid();}
    let tFloor = floorRoot.x;
    if (!massCapRayFinite(tFloor)) { return massCapRayInvalid(); }
    let clipGuard = oppositeGuard + snapPlaneGuard / abs(rd.y) + 8.0 * MASS_CAP_RAY_ULP * abs(tFloor);
    if (!massCapRayFinite(clipGuard)) { return massCapRayInvalid(); }
    if (rd.y > 0.0) {
      if (tFloor > 0.0) { return massCapRayInvalid(); }
    } else if (tFloor > 0.0) {
      if (tFloor <= clipGuard || abs(tFloor - tOpposite) <= clipGuard) { return massCapRayInvalid(); }
      if (tFloor < tOpposite) {
        exit = tFloor;
        exitNormal = vec3f(0.0, -1.0, 0.0);
        fromFloor = true;
      }
    }
  }
  if (!(exit > oppositeGuard)) { return massCapRayInvalid(); }
  if (!massCapRayFinite3(exitNormal) || !(length(exitNormal) > 0.0)) { return massCapRayInvalid(); }
  let fromSphere = !fromFloor && exit == tOpposite;
  if (fromFloor == fromSphere) { return massCapRayInvalid(); }
  return MassCapRayInterval(1u, 1u, 1u, 0u, 0.0, exit, vec3f(0.0), exitNormal);
}
