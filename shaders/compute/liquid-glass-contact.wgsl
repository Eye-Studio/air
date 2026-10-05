// Shared continuous glass contact helper (no bindings / entry points).
// Ports engine/water vessel SDF + translating/rotating remaining-time CCD.
// Frictionless inelastic finite-radius particle vs finite open hollow cylinder.

const GLASS_F32_MAX: f32 = 3.4028234663852886e+38;
const GLASS_PI: f32 = 3.141592653589793;
const GLASS_EPS: f32 = 1.1920928955078125e-7;
const GLASS_QUAT_EPS: f32 = 1.0e-12;
// Below this half-angle, sin(theta) is too small/unreliable for slerp weights.
const GLASS_SLERP_SMALL: f32 = 1.0e-4;
const GLASS_ANGLE_LIMIT: f32 = GLASS_PI * 0.5 + 1.0e-10;
const GLASS_MAX_WINDOW_ANGLE: f32 = GLASS_PI / 8.0;
const GLASS_MAX_CONTACTS: u32 = 32u;
const GLASS_MAX_SWEEP_ITERS: u32 = 256u;
const GLASS_STALL_LIMIT: u32 = 12u;

const GLASS_SWEEP_CLEAR: u32 = 0u;
const GLASS_SWEEP_HIT: u32 = 1u;
const GLASS_SWEEP_OVERLAP: u32 = 2u;
const GLASS_SWEEP_UNRESOLVED: u32 = 3u;
const GLASS_SWEEP_INVALID: u32 = 4u;

struct GlassMotion {
  previousPosition: vec3f,
  previousQuaternion: vec4f,
  position: vec3f,
  quaternion: vec4f,
  dimensions: vec4f,
}

struct GlassContactResult {
  position: vec3f,
  velocity: vec3f,
  ok: u32,
  work: u32,
  // Mass-independent vessel opposite delta-v / solver-origin moment; scale by mass downstream.
  reactionDeltaVelocity: vec3f,
  reactionMoment: vec3f,
}

struct GlassPoseLocal {
  position: vec3f,
  orientation: vec4f,
}

struct GlassDims {
  innerR: f32,
  outerR: f32,
  height: f32,
  bottomThickness: f32,
}

struct GlassMotionDerived {
  angle: f32,
  linearVelocity: vec3f,
  angularVelocity: vec3f,
  q0: vec4f,
  q1: vec4f,
  c0: vec3f,
  c1: vec3f,
  changesGeometry: bool,
  valid: bool,
}

struct GlassBoundaryHit {
  distance: f32,
  normal: vec3f,
  surfacePoint: vec3f,
  valid: bool,
}

struct GlassSweepResult {
  position: vec3f,
  normal: vec3f,
  boundaryVelocity: vec3f,
  fraction: f32,
  clearance: f32,
  status: u32,
  iterations: u32,
}

struct GlassResolveState {
  position: vec3f,
  velocity: vec3f,
  ok: u32,
  work: u32,
  reactionDeltaVelocity: vec3f,
  reactionMoment: vec3f,
}

struct GlassReactionAccum {
  deltaVelocity: vec3f,
  moment: vec3f,
  ok: bool,
}

fn glassFiniteF32(x: f32) -> bool {
  return abs(x) <= GLASS_F32_MAX;
}

fn glassFiniteVec3(v: vec3f) -> bool {
  return glassFiniteF32(v.x) && glassFiniteF32(v.y) && glassFiniteF32(v.z);
}

fn glassFiniteVec4(v: vec4f) -> bool {
  return glassFiniteF32(v.x) && glassFiniteF32(v.y) && glassFiniteF32(v.z) && glassFiniteF32(v.w);
}

fn glassFail(start: vec3f, velocity: vec3f, work: u32) -> GlassContactResult {
  // Whole-invocation failure: never leak partial reaction aggregates.
  return GlassContactResult(start, velocity, 0u, work, vec3f(0.0), vec3f(0.0));
}

fn glassOk(
  position: vec3f,
  velocity: vec3f,
  work: u32,
  reactionDeltaVelocity: vec3f,
  reactionMoment: vec3f,
) -> GlassContactResult {
  return GlassContactResult(
    position, velocity, 1u, work, reactionDeltaVelocity, reactionMoment);
}

fn glassReactionEmpty() -> GlassReactionAccum {
  return GlassReactionAccum(vec3f(0.0), vec3f(0.0), true);
}

fn glassReactionAdd(
  prior: GlassReactionAccum,
  oppositeDv: vec3f,
  surfacePoint: vec3f,
) -> GlassReactionAccum {
  if (!prior.ok) {
    return GlassReactionAccum(vec3f(0.0), vec3f(0.0), false);
  }
  if (!glassFiniteVec3(oppositeDv) || !glassFiniteVec3(surfacePoint)) {
    return GlassReactionAccum(vec3f(0.0), vec3f(0.0), false);
  }
  let momentDelta = cross(surfacePoint, oppositeDv);
  if (!glassFiniteVec3(momentDelta)) {
    return GlassReactionAccum(vec3f(0.0), vec3f(0.0), false);
  }
  let nextDelta = prior.deltaVelocity + oppositeDv;
  let nextMoment = prior.moment + momentDelta;
  if (!glassFiniteVec3(nextDelta) || !glassFiniteVec3(nextMoment)) {
    return GlassReactionAccum(vec3f(0.0), vec3f(0.0), false);
  }
  return GlassReactionAccum(nextDelta, nextMoment, true);
}

// Vessel opposite delta-v for an inward glass velocity correction (inward < 0).
// Particle dv = -normal * inward; vessel opposite = normal * inward. No mass/dt.
fn glassReactionFromInward(
  prior: GlassReactionAccum,
  inward: f32,
  normal: vec3f,
  surfacePoint: vec3f,
) -> GlassReactionAccum {
  if (!(inward < 0.0)) {
    return prior;
  }
  if (!glassFiniteF32(inward) || !glassFiniteVec3(normal)) {
    return GlassReactionAccum(vec3f(0.0), vec3f(0.0), false);
  }
  return glassReactionAdd(prior, normal * inward, surfacePoint);
}

fn glassResolveFail(start: vec3f, velocity: vec3f, work: u32) -> GlassResolveState {
  return GlassResolveState(start, velocity, 0u, work, vec3f(0.0), vec3f(0.0));
}

fn glassResolveOk(
  position: vec3f,
  velocity: vec3f,
  work: u32,
  reaction: GlassReactionAccum,
) -> GlassResolveState {
  if (!reaction.ok || !glassFiniteVec3(reaction.deltaVelocity) || !glassFiniteVec3(reaction.moment)) {
    return glassResolveFail(position, velocity, work);
  }
  return GlassResolveState(
    position, velocity, 1u, work, reaction.deltaVelocity, reaction.moment);
}

fn glassNormalizeQuat(q: vec4f) -> vec4f {
  let n = length(q);
  if (!(n > GLASS_QUAT_EPS) || !glassFiniteF32(n)) {
    return vec4f(0.0, 0.0, 0.0, 0.0);
  }
  return q / n;
}

fn glassQuatNeg(q: vec4f) -> vec4f {
  return -q;
}

fn glassRotateByQuat(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn glassRotateInverse(q: vec4f, v: vec3f) -> vec3f {
  return glassRotateByQuat(vec4f(-q.xyz, q.w), v);
}

fn glassChordAngle(a: vec4f, b: vec4f) -> f32 {
  let halfChord = length(a - b) * 0.5;
  return 4.0 * asin(min(1.0, halfChord));
}

// Even Taylor for sinc(x)=sin(x)/x: 1 - x^2/6 + x^4/120 - x^6/5040.
fn glassSincPoly(x: f32) -> f32 {
  let x2 = x * x;
  return 1.0 - x2 * (1.0 / 6.0 - x2 * (1.0 / 120.0 - x2 * (1.0 / 5040.0)));
}

fn glassInterpQuat(a: vec4f, b: vec4f, angle: f32, t: f32) -> vec4f {
  var wa = 1.0 - t;
  var wb = t;
  if (angle > 0.0) {
    let theta = angle * 0.5;
    if (abs(theta) < GLASS_SLERP_SMALL) {
      // Stable SLERP weights use sinc ratios without dividing by small sin(theta).
      let sincTheta = glassSincPoly(theta);
      if (!(abs(sincTheta) > GLASS_QUAT_EPS)) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
      }
      wa = (1.0 - t) * glassSincPoly((1.0 - t) * theta) / sincTheta;
      wb = t * glassSincPoly(t * theta) / sincTheta;
    } else {
      let sinTheta = sin(theta);
      if (!(abs(sinTheta) > GLASS_QUAT_EPS)) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
      }
      wa = sin((1.0 - t) * theta) / sinTheta;
      wb = sin(t * theta) / sinTheta;
    }
  }
  return glassNormalizeQuat(a * wa + b * wb);
}

fn glassParseDims(d: vec4f) -> GlassDims {
  return GlassDims(d.x, d.y, d.z, d.w);
}

fn glassDimsValid(d: GlassDims) -> bool {
  if (!(d.innerR > 0.0) || !(d.outerR > d.innerR) || !(d.height > 0.0)
    || !(d.bottomThickness > 0.0) || !(d.bottomThickness < d.height)) {
    return false;
  }
  return glassFiniteF32(d.innerR) && glassFiniteF32(d.outerR)
    && glassFiniteF32(d.height) && glassFiniteF32(d.bottomThickness);
}

fn glassRectDistance(r: f32, y: f32, r0: f32, r1: f32, y0: f32, y1: f32) -> f32 {
  let dr = abs(r - (r0 + r1) * 0.5) - (r1 - r0) * 0.5;
  let dy = abs(y - (y0 + y1) * 0.5) - (y1 - y0) * 0.5;
  return length(vec2f(max(dr, 0.0), max(dy, 0.0))) + min(max(dr, dy), 0.0);
}

fn glassLocalDistance(dims: GlassDims, p: vec3f) -> f32 {
  let r = length(vec2f(p.x, p.z));
  let wall = glassRectDistance(r, p.y, dims.innerR, dims.outerR, dims.bottomThickness, dims.height);
  let bottomDr = r - dims.outerR;
  let bottomDy = abs(p.y - dims.bottomThickness * 0.5) - dims.bottomThickness * 0.5;
  let bottom = length(vec2f(max(bottomDr, 0.0), max(bottomDy, 0.0)))
    + min(max(bottomDr, bottomDy), 0.0);
  return min(wall, bottom);
}

fn glassToLocal(pose: GlassPoseLocal, worldPoint: vec3f) -> vec3f {
  return glassRotateInverse(pose.orientation, worldPoint - pose.position);
}

fn glassFromLocal(pose: GlassPoseLocal, localPoint: vec3f) -> vec3f {
  return pose.position + glassRotateByQuat(pose.orientation, localPoint);
}

fn glassSignedDistance(pose: GlassPoseLocal, dims: GlassDims, worldPoint: vec3f) -> f32 {
  return glassLocalDistance(dims, glassToLocal(pose, worldPoint));
}

fn glassQueryFeature(pose: GlassPoseLocal, dims: GlassDims, worldPoint: vec3f, feature: u32) -> GlassBoundaryHit {
  let p = glassToLocal(pose, worldPoint);
  let r = length(vec2f(p.x, p.z));
  let wall = glassRectDistance(r, p.y, dims.innerR, dims.outerR, dims.bottomThickness, dims.height);
  let bottomDr = r - dims.outerR;
  let bottomDy = abs(p.y - dims.bottomThickness * 0.5) - dims.bottomThickness * 0.5;
  let bottom = length(vec2f(max(bottomDr, 0.0), max(bottomDy, 0.0)))
    + min(max(bottomDr, bottomDy), 0.0);
  let wallSelected = feature == 1u || (feature == 0u && wall <= bottom);
  let radialOffset = r - (dims.innerR + dims.outerR) * 0.5;
  var verticalCenter = dims.bottomThickness * 0.5;
  if (wallSelected) {
    verticalCenter = (dims.bottomThickness + dims.height) * 0.5;
  }
  let verticalOffset = p.y - verticalCenter;
  var dr = bottomDr;
  var dy = bottomDy;
  if (wallSelected) {
    dr = abs(radialOffset) - (dims.outerR - dims.innerR) * 0.5;
    dy = abs(verticalOffset) - (dims.height - dims.bottomThickness) * 0.5;
  }
  var radialSign = 1.0;
  if (wallSelected && radialOffset < 0.0) {
    radialSign = -1.0;
  }
  var verticalSign = 1.0;
  if (verticalOffset < 0.0) {
    verticalSign = -1.0;
  }
  let outsideLength = length(vec2f(max(dr, 0.0), max(dy, 0.0)));
  var nr: f32;
  var ny: f32;
  if (outsideLength > 0.0) {
    nr = radialSign * max(dr, 0.0) / outsideLength;
    ny = verticalSign * max(dy, 0.0) / outsideLength;
  } else if (dr > dy) {
    nr = radialSign;
    ny = 0.0;
  } else {
    nr = 0.0;
    ny = verticalSign;
  }
  var rx = 1.0;
  var rz = 0.0;
  if (r > 0.0) {
    rx = p.x / r;
    rz = p.z / r;
  }
  let localNormal = vec3f(nr * rx, ny, nr * rz);
  let normal = glassRotateByQuat(pose.orientation, localNormal);
  let distance = select(bottom, wall, wallSelected);
  if (!glassFiniteF32(distance) || !glassFiniteVec3(normal)) {
    return GlassBoundaryHit(0.0, vec3f(0.0), vec3f(0.0), false);
  }
  let surfacePoint = worldPoint - normal * distance;
  if (!glassFiniteVec3(surfacePoint)) {
    return GlassBoundaryHit(0.0, vec3f(0.0), vec3f(0.0), false);
  }
  return GlassBoundaryHit(distance, normal, surfacePoint, true);
}

fn glassQueryBoundary(pose: GlassPoseLocal, dims: GlassDims, worldPoint: vec3f) -> GlassBoundaryHit {
  return glassQueryFeature(pose, dims, worldPoint, 0u);
}

fn glassBoundaryVelocityAt(
  center: vec3f,
  linearVelocity: vec3f,
  angularVelocity: vec3f,
  point: vec3f,
) -> vec3f {
  let r = point - center;
  return linearVelocity + cross(angularVelocity, r);
}

fn glassCylinderAxis(q: vec4f) -> vec3f {
  return vec3f(
    2.0 * (q.x * q.y - q.z * q.w),
    1.0 - 2.0 * (q.x * q.x + q.z * q.z),
    2.0 * (q.y * q.z + q.x * q.w),
  );
}

fn glassMotionChangesGeometry(
  dims: GlassDims,
  angle: f32,
  q0: vec4f,
  angularVelocity: vec3f,
  tolerance: f32,
) -> bool {
  if (!(angle > 0.0)) {
    return false;
  }
  let axis = glassCylinderAxis(q0);
  let speed = length(angularVelocity);
  if (!(speed > 0.0)) {
    return angle > 0.0;
  }
  let offAxis = length(cross(angularVelocity, axis)) / speed;
  let extent = max(dims.height, dims.outerR);
  let errorBound = extent * angle * offAxis;
  return !(offAxis <= GLASS_EPS * 16.0 && glassFiniteF32(errorBound)
    && errorBound <= tolerance * 0.001);
}

fn glassDeriveMotion(motion: GlassMotion, dt: f32, tolerance: f32) -> GlassMotionDerived {
  var invalid = GlassMotionDerived(
    0.0, vec3f(0.0), vec3f(0.0), vec4f(0.0), vec4f(0.0),
    vec3f(0.0), vec3f(0.0), false, false,
  );
  if (!(dt > 0.0) || !glassFiniteF32(dt) || !glassFiniteF32(tolerance) || !(tolerance > 0.0)) {
    return invalid;
  }
  let dims = glassParseDims(motion.dimensions);
  if (!glassDimsValid(dims)) {
    return invalid;
  }
  if (!glassFiniteVec3(motion.previousPosition) || !glassFiniteVec3(motion.position)
    || !glassFiniteVec4(motion.previousQuaternion) || !glassFiniteVec4(motion.quaternion)) {
    return invalid;
  }
  let q0 = glassNormalizeQuat(motion.previousQuaternion);
  var q1 = glassNormalizeQuat(motion.quaternion);
  if (length(q0) == 0.0 || length(q1) == 0.0) {
    return invalid;
  }
  if (dot(q0, q1) < 0.0) {
    q1 = glassQuatNeg(q1);
  }
  let angle = glassChordAngle(q0, q1);
  if (!glassFiniteF32(angle) || angle > GLASS_ANGLE_LIMIT) {
    return invalid;
  }
  let c0 = motion.previousPosition;
  let c1 = motion.position;
  let linearVelocity = (c1 - c0) / dt;
  if (!glassFiniteVec3(linearVelocity)) {
    return invalid;
  }
  let difference = q1 - q0;
  // Imaginary part of difference * conjugate(q0); preserves tiny rotations.
  let axisVec = vec3f(
    difference.x * q0.w - difference.w * q0.x - difference.y * q0.z + difference.z * q0.y,
    difference.y * q0.w - difference.w * q0.y - difference.z * q0.x + difference.x * q0.z,
    difference.z * q0.w - difference.w * q0.z - difference.x * q0.y + difference.y * q0.x,
  );
  let axisNorm = length(axisVec);
  if (angle > 0.0 && !(axisNorm > 0.0)) {
    return invalid;
  }
  var angularVelocity = vec3f(0.0);
  if (axisNorm > 0.0) {
    angularVelocity = (axisVec / axisNorm) * (angle / dt);
  }
  if (!glassFiniteVec3(angularVelocity)) {
    return invalid;
  }
  if (length(angularVelocity) * dt > GLASS_ANGLE_LIMIT) {
    return invalid;
  }
  let changes = glassMotionChangesGeometry(dims, angle, q0, angularVelocity, tolerance);
  return GlassMotionDerived(angle, linearVelocity, angularVelocity, q0, q1, c0, c1, changes, true);
}

fn glassPoseAt(derived: GlassMotionDerived, fraction: f32) -> GlassPoseLocal {
  let q = glassInterpQuat(derived.q0, derived.q1, derived.angle, fraction);
  let p = derived.c0 + (derived.c1 - derived.c0) * fraction;
  return GlassPoseLocal(p, q);
}

fn glassSweepInvalid(position: vec3f) -> GlassSweepResult {
  return GlassSweepResult(position, vec3f(0.0), vec3f(0.0), 0.0, 0.0, GLASS_SWEEP_INVALID, 0u);
}

fn glassSweepParticle(
  dims: GlassDims,
  pose0: GlassPoseLocal,
  pose1: GlassPoseLocal,
  angle: f32,
  linearVelocity: vec3f,
  angularVelocity: vec3f,
  start: vec3f,
  endpoint: vec3f,
  radius: f32,
  tolerance: f32,
  maxIterations: u32,
) -> GlassSweepResult {
  if (!(radius > 0.0) || !(tolerance > 0.0) || !(tolerance < radius)
    || maxIterations < 1u || !glassFiniteVec3(start) || !glassFiniteVec3(endpoint)) {
    return glassSweepInvalid(start);
  }
  let c0 = pose0.position;
  let c1 = pose1.position;
  let r0 = start - c0;
  let r1 = endpoint - c1;
  let dr = r1 - r0;
  var speedBound = length(dr) + angle * max(length(r0), length(r1));
  var radialOnly = false;
  var innerCavity = false;
  var radialStart = vec3f(0.0);
  var radialEnd = vec3f(0.0);
  let staticPose = GlassPoseLocal(vec3f(0.0), pose0.orientation);
  if (angle == 0.0) {
    let lp = glassToLocal(staticPose, r0);
    let le = glassToLocal(staticPose, r1);
    radialOnly = min(lp.y, le.y) > dims.bottomThickness + radius + tolerance
      && max(lp.y, le.y) <= dims.height;
    innerCavity = lp.y >= dims.bottomThickness + radius - tolerance
      && max(lp.y, le.y) <= dims.height
      && length(vec2f(lp.x, lp.z)) <= dims.innerR - radius + tolerance;
    if (radialOnly) {
      speedBound = length(vec2f(le.x - lp.x, le.z - lp.z));
    }
    radialStart = lp;
    radialEnd = le;
  }
  if (!glassFiniteVec3(c0) || !glassFiniteVec3(c1) || !glassFiniteVec3(r0)
    || !glassFiniteVec3(r1) || !glassFiniteF32(speedBound)) {
    return glassSweepInvalid(start);
  }

  var t = 0.0;
  var analyticEvaluations = 0u;
  if ((radialOnly || innerCavity) && speedBound > 0.0) {
    let p = radialStart;
    let e = radialEnd;
    let midR = (dims.innerR + dims.outerR) * 0.5;
    let halfWall = (dims.outerR - dims.innerR) * 0.5;
    var clear0: f32;
    if (radialOnly) {
      clear0 = abs(length(vec2f(p.x, p.z)) - midR) - halfWall - radius;
    } else {
      clear0 = glassLocalDistance(dims, p) - radius;
    }
    var maxCoord = max(max(abs(p.x), abs(p.z)),
      max(max(abs(e.x), abs(e.z)), dims.outerR + radius));
    if (innerCavity && e.y < p.y) {
      maxCoord = max(maxCoord, max(max(abs(p.y), abs(e.y)), dims.bottomThickness + radius));
    }
    // An uncertified analytic shortcut must fall back to bounded SDF advancement.
    // Reserve sixteen ulps for local radial/root arithmetic in f32.
    if (glassFiniteF32(clear0) && clear0 > tolerance
      && maxCoord * GLASS_EPS * 16.0 <= tolerance) {
      analyticEvaluations = 1u;
      let radialTravel = length(vec2f(e.x - p.x, e.z - p.z));
      let rr = length(vec2f(p.x, p.z));
      var boundaryRadius = dims.outerR + radius;
      if (rr < dims.innerR - radius) {
        boundaryRadius = dims.innerR - radius;
      }
      var ux = 0.0;
      var uz = 0.0;
      if (radialTravel > 0.0) {
        ux = (e.x - p.x) / radialTravel;
        uz = (e.z - p.z) / radialTravel;
      }
      let projection = p.x * ux + p.z * uz;
      let cTerm = (rr - boundaryRadius) * (rr + boundaryRadius);
      let perpendicular = p.x * uz - p.z * ux;
      let discriminant = boundaryRadius * boundaryRadius - perpendicular * perpendicular;
      if (!glassFiniteF32(cTerm) || !glassFiniteF32(discriminant)) {
        return glassSweepInvalid(start);
      }
      var root0 = 0.0;
      var root1 = 0.0;
      var rootCount = 0u;
      if (discriminant >= 0.0 && radialTravel > 0.0) {
        var signProj = 1.0;
        if (projection < 0.0) {
          signProj = -1.0;
        }
        let qRoot = -projection - signProj * sqrt(discriminant);
        if (qRoot == 0.0) {
          root0 = 0.0;
          rootCount = 1u;
        } else {
          root0 = qRoot;
          root1 = cTerm / qRoot;
          rootCount = 2u;
        }
      }
      var first = 2.0;
      var found = false;
      if (rootCount >= 1u && radialTravel > 0.0) {
        let f0 = root0 / radialTravel;
        if (f0 >= 0.0 && f0 <= 1.0) {
          first = f0;
          found = true;
        }
      }
      if (rootCount == 2u && radialTravel > 0.0) {
        let f1 = root1 / radialTravel;
        if (f1 >= 0.0 && f1 <= 1.0 && f1 < first) {
          first = f1;
          found = true;
        }
      }
      if (!found && radialTravel > 0.0) {
        var closest = 0.0;
        if (rr > dims.outerR + radius) {
          closest = clamp(-projection / radialTravel, 0.0, 1.0);
        } else if (length(vec2f(e.x, e.z)) > rr) {
          closest = 1.0;
        }
        let closestRadius = length(vec2f(
          p.x + (e.x - p.x) * closest,
          p.z + (e.z - p.z) * closest,
        ));
        let clearance = abs(closestRadius - midR) - halfWall - radius;
        if (clearance <= tolerance) {
          first = closest;
          found = true;
        }
      }
      if (innerCavity && e.y < p.y) {
        let floorFrac = (p.y - dims.bottomThickness - radius) / (p.y - e.y);
        if (floorFrac >= 0.0 && floorFrac <= 1.0 && (!found || floorFrac < first)) {
          first = floorFrac;
          found = true;
        }
      }
      if (!found) {
        return GlassSweepResult(endpoint, vec3f(0.0), vec3f(0.0), 1.0, 0.0, GLASS_SWEEP_CLEAR, 1u);
      }
      t = first;
    }
  }

  var iterationsExecuted = analyticEvaluations;
  var iter = analyticEvaluations;
  loop {
    if (iter >= maxIterations) {
      break;
    }
    iterationsExecuted = iterationsExecuted + 1u;

    let relative = r0 + dr * t;
    let orient = glassInterpQuat(pose0.orientation, pose1.orientation, angle, t);
    if (length(orient) == 0.0) {
      return GlassSweepResult(start + (endpoint - start) * t, vec3f(0.0), vec3f(0.0), t, 0.0,
        GLASS_SWEEP_INVALID, iterationsExecuted);
    }
    let shape = GlassPoseLocal(vec3f(0.0), orient);
    var distance: f32;
    if (radialOnly) {
      let local = glassToLocal(shape, relative);
      let midR = (dims.innerR + dims.outerR) * 0.5;
      let halfWall = (dims.outerR - dims.innerR) * 0.5;
      distance = abs(length(vec2f(local.x, local.z)) - midR) - halfWall;
    } else {
      distance = glassSignedDistance(shape, dims, relative);
    }
    let clearance = distance - radius;
    if (!glassFiniteF32(clearance)) {
      return GlassSweepResult(start + (endpoint - start) * t, vec3f(0.0), vec3f(0.0), t, clearance,
        GLASS_SWEEP_INVALID, iterationsExecuted);
    }
    // Rounded analytic roots must not become contacts on the opposite face.
    if (clearance < -tolerance) {
      return GlassSweepResult(start, vec3f(0.0), vec3f(0.0), 0.0, clearance,
        GLASS_SWEEP_OVERLAP, iterationsExecuted);
    }
    if (clearance <= tolerance) {
      let boundary = glassQueryBoundary(shape, dims, relative);
      if (!boundary.valid) {
        return GlassSweepResult(start + (endpoint - start) * t, vec3f(0.0), vec3f(0.0), t, clearance,
          GLASS_SWEEP_INVALID, iterationsExecuted);
      }
      let hitPos = start + (endpoint - start) * t;
      // Relative-space surface + vessel center at TOI -> solver-frame omega cross r.
      let centerSolver = c0 + (c1 - c0) * t;
      let surfaceSolver = centerSolver + boundary.surfacePoint;
      let bv = glassBoundaryVelocityAt(centerSolver, linearVelocity, angularVelocity, surfaceSolver);
      if (!glassFiniteVec3(bv) || !glassFiniteVec3(boundary.normal)) {
        return GlassSweepResult(hitPos, vec3f(0.0), vec3f(0.0), t, clearance,
          GLASS_SWEEP_INVALID, iterationsExecuted);
      }
      return GlassSweepResult(hitPos, boundary.normal, bv, t, clearance,
        GLASS_SWEEP_HIT, iterationsExecuted);
    }
    if (t == 1.0 || speedBound == 0.0) {
      return GlassSweepResult(endpoint, vec3f(0.0), vec3f(0.0), 1.0, clearance,
        GLASS_SWEEP_CLEAR, iterationsExecuted);
    }
    let nextT = min(1.0, t + clearance / speedBound * 0.9);
    if (nextT == t) {
      break;
    }
    t = nextT;
    iter = iter + 1u;
  }
  let unresolvedPos = start + (endpoint - start) * t;
  return GlassSweepResult(unresolvedPos, vec3f(0.0), vec3f(0.0), t, 0.0,
    GLASS_SWEEP_UNRESOLVED, iterationsExecuted);
}

fn glassFinishTranslating(
  dims: GlassDims,
  derived: GlassMotionDerived,
  relativePoint: vec3f,
  relativeVelocity: vec3f,
  carry: vec3f,
  start: vec3f,
  velocity: vec3f,
  work: u32,
  radius: f32,
  tolerance: f32,
  reaction: GlassReactionAccum,
) -> GlassResolveState {
  let outP = relativePoint + derived.c1;
  let outV = relativeVelocity + carry;
  if (!glassFiniteVec3(outP) || !glassFiniteVec3(outV) || !reaction.ok) {
    return glassResolveFail(start, velocity, work);
  }
  let finalPose = GlassPoseLocal(derived.c1, derived.q0);
  let clearance = glassSignedDistance(finalPose, dims, outP) - radius;
  if (!glassFiniteF32(clearance) || clearance < -tolerance) {
    return glassResolveFail(start, velocity, work);
  }
  return glassResolveOk(outP, outV, work, reaction);
}

fn glassResolveTranslating(
  dims: GlassDims,
  derived: GlassMotionDerived,
  start: vec3f,
  velocity: vec3f,
  dt: f32,
  radius: f32,
  tolerance: f32,
  maxWork: u32,
) -> GlassResolveState {
  let carry = derived.linearVelocity;
  var p = start - derived.c0;
  var v = velocity - carry;
  if (!glassFiniteVec3(p) || !glassFiniteVec3(v) || !glassFiniteVec3(carry)) {
    return glassResolveFail(start, velocity, 0u);
  }
  let staticPose = GlassPoseLocal(vec3f(0.0), derived.q0);
  var remaining = dt;
  var work = 0u;
  var eventCount = 0u;
  var reaction = glassReactionEmpty();
  loop {
    if (eventCount >= GLASS_MAX_CONTACTS) {
      return glassResolveFail(start, velocity, work);
    }
    if (work >= maxWork) {
      return glassResolveFail(start, velocity, work);
    }
    let endpoint = p + v * remaining;
    if (!glassFiniteVec3(endpoint)) {
      return glassResolveFail(start, velocity, work);
    }
    let lp = glassToLocal(staticPose, p);
    let le = glassToLocal(staticPose, endpoint);
    // Certified convex cavity segment: cannot touch annular wall or bottom.
    if (min(lp.y, le.y) > dims.bottomThickness + radius + tolerance
      && max(length(vec2f(lp.x, lp.z)), length(vec2f(le.x, le.z)))
        < dims.innerR - radius - tolerance) {
      return glassFinishTranslating(
        dims, derived, endpoint, v, carry, start, velocity, work, radius, tolerance, reaction);
    }
    let budget = min(GLASS_MAX_SWEEP_ITERS, maxWork - work);
    let hit = glassSweepParticle(
      dims, staticPose, staticPose, 0.0, vec3f(0.0), vec3f(0.0),
      p, endpoint, radius, tolerance, budget,
    );
    work = work + hit.iterations;
    if (hit.status == GLASS_SWEEP_CLEAR) {
      return glassFinishTranslating(
        dims, derived, endpoint, v, carry, start, velocity, work, radius, tolerance, reaction);
    }
    if (hit.status != GLASS_SWEEP_HIT) {
      return glassResolveFail(start, velocity, work);
    }
    let n = hit.normal;
    let inward = dot(v, n);
    if (inward < 0.0) {
      // Reconstruct solver-frame impact surface at elapsed fraction + moving center.
      let elapsed = (dt - remaining) + remaining * hit.fraction;
      let center = derived.c0 + carry * elapsed;
      let distance = hit.clearance + radius;
      let surfaceRel = hit.position - n * distance;
      let surfaceSolver = center + surfaceRel;
      if (!glassFiniteF32(elapsed) || !glassFiniteVec3(center)
        || !glassFiniteF32(distance) || !glassFiniteVec3(surfaceSolver)) {
        return glassResolveFail(start, velocity, work);
      }
      reaction = glassReactionFromInward(reaction, inward, n, surfaceSolver);
      if (!reaction.ok) {
        return glassResolveFail(start, velocity, work);
      }
      v = v - n * inward;
    }
    p = hit.position + n * (tolerance * 4.0);
    remaining = remaining * (1.0 - hit.fraction);
    eventCount = eventCount + 1u;
    if (remaining == 0.0) {
      return glassFinishTranslating(
        dims, derived, p, v, carry, start, velocity, work, radius, tolerance, reaction);
    }
  }
  return glassResolveFail(start, velocity, work);
}

struct GlassFloorContactState {
  position: vec3f,
  velocity: vec3f,
  ok: bool,
}

fn glassFloorClearance(position: vec3f, floorHeight: f32, radius: f32) -> f32 {
  return position.y - floorHeight - radius;
}

fn glassFloorNormal() -> vec3f {
  return vec3f(0.0, 1.0, 0.0);
}

fn glassFloorFlagsValid(previousFlag: f32, currentFlag: f32) -> bool {
  return previousFlag == currentFlag && (previousFlag == 0.0 || previousFlag == 1.0);
}

fn glassFloorPacketValid(height: f32, previousFlag: f32, currentFlag: f32, radius: f32) -> bool {
  if (!glassFloorFlagsValid(previousFlag, currentFlag) || !glassFiniteF32(height)) { return false; }
  if (previousFlag == 0.0) { return height == 0.0; }
  return abs(height) <= 4096.0 && height + radius > height;
}

fn glassApplyFloorContact(position: vec3f, velocity: vec3f,
  floorHeight: f32, radius: f32, tolerance: f32) -> GlassFloorContactState {
  let n = glassFloorNormal();
  var v = velocity;
  let inward = dot(v, n);
  if (inward < 0.0) {
    v = v - n * inward;
  }
  // A plane needs no skin: keep valid support positions intact. If correction
  // is needed, round its support outward by one representable value.
  let support = floorHeight + radius;
  var upperSupport = support;
  if (support > 0.0) { upperSupport = bitcast<f32>(bitcast<u32>(support) + 1u); }
  if (support < 0.0) { upperSupport = bitcast<f32>(bitcast<u32>(support) - 1u); }
  let p = vec3f(position.x, select(position.y, upperSupport, position.y < support), position.z);
  let clearance = glassFloorClearance(p, floorHeight, radius);
  let ok = glassFiniteF32(clearance) && clearance >= -tolerance
    && glassFiniteVec3(p) && glassFiniteVec3(v);
  return GlassFloorContactState(p, v, ok);
}

// Remaining-time CCD core. Optional static world floor truncates the glass sweep
// window to the earliest floor TOI; translating+floor reuses this path.
fn glassResolveRemainingTime(
  dims: GlassDims,
  derived: GlassMotionDerived,
  start: vec3f,
  velocity: vec3f,
  dt: f32,
  radius: f32,
  tolerance: f32,
  maxWork: u32,
  floorEnabled: bool,
  floorHeight: f32,
) -> GlassResolveState {
  var p = start;
  var v = velocity;
  var t0 = 0.0;
  var work = 0u;
  var contactCount = 0u;
  var lastProgress = -1.0;
  var stallCount = 0u;
  var reaction = glassReactionEmpty();

  if (floorEnabled) {
    let initialFloor = glassFloorClearance(start, floorHeight, radius);
    if (!glassFiniteF32(initialFloor) || initialFloor < -tolerance) {
      return glassResolveFail(start, velocity, work);
    }
  }

  loop {
    if (!(t0 < 1.0)) {
      break;
    }
    if (work >= maxWork) {
      return glassResolveFail(start, velocity, work);
    }
    if (contactCount >= GLASS_MAX_CONTACTS) {
      return glassResolveFail(start, velocity, work);
    }

    let remainingAngle = derived.angle * (1.0 - t0);
    var windowSpan = 1.0 - t0;
    if (remainingAngle > GLASS_MAX_WINDOW_ANGLE) {
      windowSpan = min(1.0 - t0, GLASS_MAX_WINDOW_ANGLE / max(derived.angle, 1.0e-30));
    }
    var t1 = t0 + windowSpan;
    if (stallCount > 0u) {
      let shrinkPow = min(stallCount, 6u);
      var denom = 1.0;
      var k = 0u;
      loop {
        if (k >= shrinkPow) { break; }
        denom = denom * 2.0;
        k = k + 1u;
      }
      let shrink = max(1.0e-4, windowSpan / denom);
      t1 = t0 + min(windowSpan, shrink);
    }
    var windowDt = dt * (t1 - t0);
    if (!(windowDt > 0.0)) {
      return glassResolveFail(start, velocity, work);
    }

    let poseStart = glassPoseAt(derived, t0);
    if (length(poseStart.orientation) == 0.0) {
      return glassResolveFail(start, velocity, work);
    }
    let startClearance = glassSignedDistance(poseStart, dims, p) - radius;
    if (!glassFiniteF32(startClearance)) {
      return glassResolveFail(start, velocity, work);
    }
    if (startClearance < -tolerance) {
      return glassResolveFail(start, velocity, work);
    }
    if (startClearance <= tolerance) {
      if (contactCount >= GLASS_MAX_CONTACTS) {
        return glassResolveFail(start, velocity, work);
      }
      let frame = glassQueryBoundary(poseStart, dims, p);
      if (!frame.valid) {
        return glassResolveFail(start, velocity, work);
      }
      let bv = glassBoundaryVelocityAt(
        poseStart.position, derived.linearVelocity, derived.angularVelocity, frame.surfacePoint);
      let inward = dot(v - bv, frame.normal);
      if (inward < 0.0) {
        reaction = glassReactionFromInward(reaction, inward, frame.normal, frame.surfacePoint);
        if (!reaction.ok) {
          return glassResolveFail(start, velocity, work);
        }
        v = v - frame.normal * inward;
      }
      p = p + frame.normal * (tolerance * 4.0);
      contactCount = contactCount + 1u;
      lastProgress = -1.0;
      stallCount = 0u;
      if (floorEnabled) {
        let afterGlass = glassFloorClearance(p, floorHeight, radius);
        if (!glassFiniteF32(afterGlass) || afterGlass < -tolerance) {
          return glassResolveFail(start, velocity, work);
        }
        if (afterGlass <= tolerance) {
          if (contactCount >= GLASS_MAX_CONTACTS) {
            return glassResolveFail(start, velocity, work);
          }
          let floored = glassApplyFloorContact(p, v, floorHeight, radius, tolerance);
          if (!floored.ok) {
            return glassResolveFail(start, velocity, work);
          }
          // Floor corrections are excluded from glass reaction aggregates.
          p = floored.position;
          v = floored.velocity;
          contactCount = contactCount + 1u;
        }
      }
    }

    var floorEvent = false;
    if (floorEnabled) {
      let floorClear = glassFloorClearance(p, floorHeight, radius);
      if (!glassFiniteF32(floorClear)) {
        return glassResolveFail(start, velocity, work);
      }
      if (floorClear < -tolerance) {
        return glassResolveFail(start, velocity, work);
      }
      if (floorClear <= tolerance) {
        if (contactCount >= GLASS_MAX_CONTACTS) {
          return glassResolveFail(start, velocity, work);
        }
        let floored = glassApplyFloorContact(p, v, floorHeight, radius, tolerance);
        if (!floored.ok) {
          return glassResolveFail(start, velocity, work);
        }
        p = floored.position;
        v = floored.velocity;
        contactCount = contactCount + 1u;
        lastProgress = -1.0;
        stallCount = 0u;
      } else if (v.y < 0.0) {
        let toi = floorClear / (-v.y);
        if (!glassFiniteF32(toi) || toi < 0.0) {
          return glassResolveFail(start, velocity, work);
        }
        if (toi < windowDt) {
          let frac = toi / windowDt;
          t1 = t0 + frac * (t1 - t0);
          windowDt = dt * (t1 - t0);
          if (!(windowDt > 0.0)) {
            return glassResolveFail(start, velocity, work);
          }
          floorEvent = true;
        } else if (toi == windowDt) {
          floorEvent = true;
        }
      }
    }

    let endpoint = p + v * windowDt;
    if (!glassFiniteVec3(endpoint)) {
      return glassResolveFail(start, velocity, work);
    }
    let poseEnd = glassPoseAt(derived, t1);
    if (length(poseEnd.orientation) == 0.0) {
      return glassResolveFail(start, velocity, work);
    }
    let budget = min(GLASS_MAX_SWEEP_ITERS, max(1u, maxWork - work));
    let windowAngle = derived.angle * (t1 - t0);
    let hit = glassSweepParticle(
      dims, poseStart, poseEnd, windowAngle,
      derived.linearVelocity, derived.angularVelocity,
      p, endpoint, radius, tolerance, budget,
    );
    work = work + hit.iterations;

    if (hit.status == GLASS_SWEEP_CLEAR) {
      p = endpoint;
      t0 = t1;
      lastProgress = -1.0;
      stallCount = 0u;
      if (floorEvent) {
        if (contactCount >= GLASS_MAX_CONTACTS) {
          return glassResolveFail(start, velocity, work);
        }
        let floored = glassApplyFloorContact(p, v, floorHeight, radius, tolerance);
        if (!floored.ok) {
          return glassResolveFail(start, velocity, work);
        }
        p = floored.position;
        v = floored.velocity;
        contactCount = contactCount + 1u;
      }
      continue;
    }
    if (hit.status == GLASS_SWEEP_OVERLAP) {
      return glassResolveFail(start, velocity, work);
    }
    if (hit.status == GLASS_SWEEP_UNRESOLVED) {
      if (work >= maxWork) {
        return glassResolveFail(start, velocity, work);
      }
      if (hit.fraction > GLASS_EPS) {
        let absFraction = t0 + hit.fraction * (t1 - t0);
        let salvagePose = glassPoseAt(derived, absFraction);
        if (length(salvagePose.orientation) != 0.0) {
          let clearance = glassSignedDistance(salvagePose, dims, hit.position) - radius;
          if (glassFiniteF32(clearance) && clearance > tolerance) {
            p = hit.position;
            if (floorEnabled) {
              let salvageFloor = glassFloorClearance(p, floorHeight, radius);
              if (!glassFiniteF32(salvageFloor) || salvageFloor < -tolerance) {
                return glassResolveFail(start, velocity, work);
              }
            }
            if (absFraction <= lastProgress + 1.0e-15) {
              stallCount = stallCount + 1u;
            } else if (stallCount > 0u) {
              stallCount = stallCount - 1u;
            }
            lastProgress = absFraction;
            t0 = absFraction;
            if (stallCount > GLASS_STALL_LIMIT) {
              return glassResolveFail(start, velocity, work);
            }
            continue;
          }
        }
      }
      if ((t1 - t0) > 1.0e-5) {
        stallCount = stallCount + 1u;
        if (stallCount > GLASS_STALL_LIMIT) {
          return glassResolveFail(start, velocity, work);
        }
        continue;
      }
      return glassResolveFail(start, velocity, work);
    }
    if (hit.status != GLASS_SWEEP_HIT) {
      return glassResolveFail(start, velocity, work);
    }

    let absFraction = t0 + hit.fraction * (t1 - t0);
    if (contactCount >= GLASS_MAX_CONTACTS) {
      return glassResolveFail(start, velocity, work);
    }
    let impactPose = glassPoseAt(derived, absFraction);
    if (length(impactPose.orientation) == 0.0) {
      return glassResolveFail(start, velocity, work);
    }
    let frame = glassQueryBoundary(impactPose, dims, hit.position);
    if (!frame.valid) {
      return glassResolveFail(start, velocity, work);
    }
    let bv = glassBoundaryVelocityAt(
      impactPose.position, derived.linearVelocity, derived.angularVelocity, frame.surfacePoint);
    let inward = dot(v - bv, frame.normal);
    if (inward < 0.0) {
      reaction = glassReactionFromInward(reaction, inward, frame.normal, frame.surfacePoint);
      if (!reaction.ok) {
        return glassResolveFail(start, velocity, work);
      }
      v = v - frame.normal * inward;
    }
    p = hit.position + frame.normal * (tolerance * 4.0);
    contactCount = contactCount + 1u;
    lastProgress = -1.0;
    stallCount = 0u;
    if (floorEnabled) {
      let afterGlass = glassFloorClearance(p, floorHeight, radius);
      if (!glassFiniteF32(afterGlass) || afterGlass < -tolerance) {
        return glassResolveFail(start, velocity, work);
      }
      if (afterGlass <= tolerance) {
        if (contactCount >= GLASS_MAX_CONTACTS) {
          return glassResolveFail(start, velocity, work);
        }
        let floored = glassApplyFloorContact(p, v, floorHeight, radius, tolerance);
        if (!floored.ok) {
          return glassResolveFail(start, velocity, work);
        }
        p = floored.position;
        v = floored.velocity;
        contactCount = contactCount + 1u;
      }
    }
    t0 = absFraction;
    if (t0 == 1.0) {
      break;
    }
  }

  if (!glassFiniteVec3(p) || !glassFiniteVec3(v) || !reaction.ok) {
    return glassResolveFail(start, velocity, work);
  }
  let finalPose = glassPoseAt(derived, 1.0);
  if (length(finalPose.orientation) == 0.0) {
    return glassResolveFail(start, velocity, work);
  }
  let clearance = glassSignedDistance(finalPose, dims, p) - radius;
  if (!glassFiniteF32(clearance) || clearance < -tolerance) {
    return glassResolveFail(start, velocity, work);
  }
  if (floorEnabled) {
    let floorClear = glassFloorClearance(p, floorHeight, radius);
    if (!glassFiniteF32(floorClear) || floorClear < -tolerance) {
      return glassResolveFail(start, velocity, work);
    }
  }
  return glassResolveOk(p, v, work, reaction);
}

fn glassResolveRotating(
  dims: GlassDims,
  derived: GlassMotionDerived,
  start: vec3f,
  velocity: vec3f,
  dt: f32,
  radius: f32,
  tolerance: f32,
  maxWork: u32,
) -> GlassResolveState {
  return glassResolveRemainingTime(
    dims, derived, start, velocity, dt, radius, tolerance, maxWork, false, 0.0);
}

fn resolveGlassContact(
  start: vec3f,
  velocity: vec3f,
  dt: f32,
  radius: f32,
  motion: GlassMotion,
  tolerance: f32,
  maxWork: u32,
) -> GlassContactResult {
  if (!glassFiniteVec3(start) || !glassFiniteVec3(velocity)
    || !(dt > 0.0) || !glassFiniteF32(dt)
    || !(radius > 0.0) || !glassFiniteF32(radius)
    || !(tolerance > 0.0) || !(tolerance < radius) || !glassFiniteF32(tolerance)
    || maxWork < 1u) {
    return glassFail(start, velocity, 0u);
  }
  let derived = glassDeriveMotion(motion, dt, tolerance);
  if (!derived.valid) {
    return glassFail(start, velocity, 0u);
  }
  let dims = glassParseDims(motion.dimensions);
  var state: GlassResolveState;
  if (derived.changesGeometry) {
    state = glassResolveRotating(dims, derived, start, velocity, dt, radius, tolerance, maxWork);
  } else {
    state = glassResolveTranslating(dims, derived, start, velocity, dt, radius, tolerance, maxWork);
  }
  if (state.ok == 0u) {
    return glassFail(start, velocity, state.work);
  }
  if (!glassFiniteVec3(state.position) || !glassFiniteVec3(state.velocity)
    || !glassFiniteVec3(state.reactionDeltaVelocity) || !glassFiniteVec3(state.reactionMoment)) {
    return glassFail(start, velocity, state.work);
  }
  let projected = liquidWorldProjectFinalVelocityWithReaction(
    state.position, state.velocity, derived, dims, radius, tolerance, state.work, vec2f(0.0),
    state.reactionDeltaVelocity, state.reactionMoment);
  if (projected.ok == 0u) { return glassFail(start, velocity, state.work); }
  return projected;
}

fn glassProjectFinalVelocity(position: vec3f, velocity: vec3f,
  derived: GlassMotionDerived, dims: GlassDims, radius: f32, tolerance: f32,
  work: u32) -> GlassContactResult {
  return liquidWorldProjectFinalVelocity(position, velocity, derived, dims,
    radius, tolerance, work, vec2f(0.0));
}

fn liquidWorldProjectFinalVelocity(position: vec3f, velocity: vec3f,
  derived: GlassMotionDerived, dims: GlassDims, radius: f32, tolerance: f32,
  work: u32, floor: vec2f) -> GlassContactResult {
  // Frame callers keep this arity; prior reaction starts at exact zero.
  return liquidWorldProjectFinalVelocityWithReaction(
    position, velocity, derived, dims, radius, tolerance, work, floor, vec3f(0.0), vec3f(0.0));
}

fn liquidWorldProjectFinalVelocityWithReaction(position: vec3f, velocity: vec3f,
  derived: GlassMotionDerived, dims: GlassDims, radius: f32, tolerance: f32,
  work: u32, floor: vec2f,
  priorReactionDeltaVelocity: vec3f, priorReactionMoment: vec3f) -> GlassContactResult {
  if (!glassFloorPacketValid(floor.x, floor.y, floor.y, radius)) {
    return glassFail(position, velocity, work);
  }
  if (!glassFiniteVec3(priorReactionDeltaVelocity) || !glassFiniteVec3(priorReactionMoment)) {
    return glassFail(position, velocity, work);
  }
  let floorEnabled = floor.y == 1.0;
  let finalPose = glassPoseAt(derived, 1.0);
  let wall = glassQueryFeature(finalPose, dims, position, 1u);
  let bottom = glassQueryFeature(finalPose, dims, position, 2u);
  let floorClear = glassFloorClearance(position, floor.x, radius);
  if (!wall.valid || !bottom.valid || wall.distance - radius < -tolerance
    || bottom.distance - radius < -tolerance
    || (floorEnabled && (!glassFiniteF32(floorClear) || floorClear < -tolerance))) {
    return glassFail(position, velocity, work);
  }
  let wallActive = abs(wall.distance - radius) <= tolerance * 8.0;
  let bottomActive = abs(bottom.distance - radius) <= tolerance * 8.0;
  let floorActive = floorEnabled && abs(floorClear) <= tolerance * 8.0;
  let wallVelocity = glassBoundaryVelocityAt(finalPose.position,
    derived.linearVelocity, derived.angularVelocity, wall.surfacePoint);
  let bottomVelocity = glassBoundaryVelocityAt(finalPose.position,
    derived.linearVelocity, derived.angularVelocity, bottom.surfacePoint);
  let floorVelocity = vec3f(0.0);
  let floorN = glassFloorNormal();
  var finalVelocity = velocity;
  var reaction = GlassReactionAccum(priorReactionDeltaVelocity, priorReactionMoment, true);
  // Simultaneous active manifolds: floor + glass wall/bottom in one projection loop.
  for (var projection = 0u; projection < 32u; projection++) {
    if (wallActive) {
      let inward = dot(finalVelocity - wallVelocity, wall.normal);
      if (inward < 0.0) {
        reaction = glassReactionFromInward(reaction, inward, wall.normal, wall.surfacePoint);
        if (!reaction.ok) { return glassFail(position, velocity, work); }
        finalVelocity = finalVelocity - wall.normal * inward;
      }
    }
    if (bottomActive) {
      let inward = dot(finalVelocity - bottomVelocity, bottom.normal);
      if (inward < 0.0) {
        reaction = glassReactionFromInward(reaction, inward, bottom.normal, bottom.surfacePoint);
        if (!reaction.ok) { return glassFail(position, velocity, work); }
        finalVelocity = finalVelocity - bottom.normal * inward;
      }
    }
    if (floorActive) {
      let inward = dot(finalVelocity - floorVelocity, floorN);
      // Floor manifold velocity corrections are excluded from glass reaction.
      if (inward < 0.0) { finalVelocity = finalVelocity - floorN * inward; }
    }
  }
  let velocityTolerance = GLASS_EPS * 8.0
    * max(1.0, max(length(finalVelocity),
      max(length(wallVelocity), max(length(bottomVelocity), length(floorVelocity)))));
  if (!glassFiniteVec3(finalVelocity) || !glassFiniteVec3(wallVelocity) || !glassFiniteVec3(bottomVelocity)
    || !reaction.ok
    || !glassFiniteVec3(reaction.deltaVelocity) || !glassFiniteVec3(reaction.moment)
    || (wallActive && dot(finalVelocity - wallVelocity, wall.normal) < -velocityTolerance)
    || (bottomActive && dot(finalVelocity - bottomVelocity, bottom.normal) < -velocityTolerance)
    || (floorActive && dot(finalVelocity - floorVelocity, floorN) < -velocityTolerance)) {
    return glassFail(position, velocity, work);
  }
  return glassOk(position, finalVelocity, work, reaction.deltaVelocity, reaction.moment);
}

fn resolveLiquidWorldContact(
  start: vec3f,
  velocity: vec3f,
  dt: f32,
  radius: f32,
  motion: GlassMotion,
  tolerance: f32,
  maxWork: u32,
  floor: vec2f,
) -> GlassContactResult {
  if (floor.y == 0.0) {
    return resolveGlassContact(start, velocity, dt, radius, motion, tolerance, maxWork);
  }
  if (floor.y != 1.0 || !glassFiniteF32(floor.x)) {
    return glassFail(start, velocity, 0u);
  }
  if (!glassFiniteVec3(start) || !glassFiniteVec3(velocity)
    || !(dt > 0.0) || !glassFiniteF32(dt)
    || !(radius > 0.0) || !glassFiniteF32(radius)
    || !(tolerance > 0.0) || !(tolerance < radius) || !glassFiniteF32(tolerance)
    || maxWork < 1u) {
    return glassFail(start, velocity, 0u);
  }
  let derived = glassDeriveMotion(motion, dt, tolerance);
  if (!derived.valid) {
    return glassFail(start, velocity, 0u);
  }
  let dims = glassParseDims(motion.dimensions);
  // Enabled floor always uses remaining-time CCD (translating included).
  let state = glassResolveRemainingTime(
    dims, derived, start, velocity, dt, radius, tolerance, maxWork, true, floor.x);
  if (state.ok == 0u) {
    return glassFail(start, velocity, state.work);
  }
  if (!glassFiniteVec3(state.position) || !glassFiniteVec3(state.velocity)
    || !glassFiniteVec3(state.reactionDeltaVelocity) || !glassFiniteVec3(state.reactionMoment)) {
    return glassFail(start, velocity, state.work);
  }
  let projected = liquidWorldProjectFinalVelocityWithReaction(
    state.position, state.velocity, derived, dims, radius, tolerance, state.work, floor,
    state.reactionDeltaVelocity, state.reactionMoment);
  if (projected.ok == 0u) { return glassFail(start, velocity, state.work); }
  return projected;
}
