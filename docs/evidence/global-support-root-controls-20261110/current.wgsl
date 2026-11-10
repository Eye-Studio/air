
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
var<private> globalRelief: array<f32,16>;
var<private> scenario: u32;
var<private> calls: u32;
const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;
fn globalReliefEnabled() -> bool { return scenario != 7u; }
fn uGravityBodyRadius() -> f32 { return 6371000.0; }
fn uCamPos() -> vec3f { return vec3f(0.0); }
fn uBodyCenter() -> vec3f { return vec3f(0.0,-6371000.0,0.0); }
fn uCameraHeight() -> f32 { return 0.0; }
fn intersectGravityBodyShellRange(ro:vec3f, rd:vec3f, radius:f32) -> vec2f { return vec2f(0.01,10.0); }
fn controlField(x:f32) -> f32 {
  if (scenario == 0u || scenario == 7u) { return 5.0-x; }
  if (scenario == 1u) { return abs(x-5.0)-1.0; }
  if (scenario == 2u) { return min(abs(x-3.0)-0.25,abs(x-7.0)-0.5); }
  if (scenario == 3u) { return (x-5.0)*(x-5.0)/20.0; }
  if (scenario == 4u) { return 1.0; }
  if (scenario == 5u) { return x-5.0; }
  return 0.025;
}
fn globalReliefTraceSample(pos:vec3f, rd:vec3f, tangentSpeed:f32) -> vec4f {
  calls += 1u;
  return vec4f(controlField(pos.x),8.0,0.02,1.0);
}
fn referenceRoot(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let miss = -1.0;
  if (!globalReliefEnabled()) { return miss; }
  let R = uGravityBodyRadius();
  if (R < 0.5) { return miss; }
  let maxH = globalRelief[5];
  let shell = intersectGravityBodyShellRange(ro, rd, R + maxH);
  var tEnter = max(minT, shell.x);
  let tExit = min(maxT, shell.y);
  if (tEnter < 0.0) { tEnter = 0.0; }
  if (!(tEnter <= tExit)) { return miss; }
  let rdLen = length(rd);
  if (!(rdLen > 1.0e-12)) { return miss; }
  // Ray angular momentum is constant along a straight ray. Before the first
  // surface root r >= R+minHeight, so this bounds its tangential speed without
  // applying the worst terrain slope to the radial component as well.
  var tangentSpeed = 0.0;
  
    let bodyRayOrigin = normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos();
    tangentSpeed = min(rdLen, length(cross(bodyRayOrigin, rd)) / (R + globalRelief[4]));
  
  let stepLimit = 1024;
  var t = tEnter;
  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);
  var f = trace.x;
  var retryConservative = false;
  if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {
    return t;
  }
  for (var i = 0; i < stepLimit; i = i + 1) {
    var rate = trace.y * rdLen;
    if (trace.w < 0.5) {
      rate = min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);
    }
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);
    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);
    var tNext = min(t + stepT, tExit);
    let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);
    let fNext = nextTrace.x;
    // Equal-sign endpoint exclusion balls must overlap to certify the whole
    // enlarged segment. Otherwise retry the original safe step, not a root
    // bracket that could have jumped over an earlier terrain intersection.
    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      retryConservative = true;
      continue;
    }
    retryConservative = false;
    let tol = max(0.05, abs(tNext) * 1.0e-6);
    if (abs(fNext) <= tol) {
      return tNext;
    }
    if (f * fNext <= 0.0) {
      let denom = fNext - f;
      var tHit = tNext;
      if (abs(denom) > 1.0e-30) {
        tHit = t - f * (tNext - t) / denom;
      }
      tHit = clamp(tHit, tEnter, tExit);
      return tHit;
    }
    if (tNext >= tExit - 1.0e-12) { return miss; }
    t = tNext;
    f = fNext;
    trace = nextTrace;
  }
  return miss;
}
fn candidateRoot(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  let miss = -1.0;
  if (!globalReliefEnabled()) { return miss; }
  let R = uGravityBodyRadius();
  if (R < 0.5) { return miss; }
  let maxH = globalRelief[5];
  let shell = intersectGravityBodyShellRange(ro, rd, R + maxH);
  var tEnter = max(minT, shell.x);
  let tExit = min(maxT, shell.y);
  if (tEnter < 0.0) { tEnter = 0.0; }
  if (!(tEnter <= tExit)) { return miss; }
  let rdLen = length(rd);
  if (!(rdLen > 1.0e-12)) { return miss; }
  // Ray angular momentum is constant along a straight ray. Before the first
  // surface root r >= R+minHeight, so this bounds its tangential speed without
  // applying the worst terrain slope to the radial component as well.
  var tangentSpeed = 0.0;
  
    let bodyRayOrigin = normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos();
    tangentSpeed = min(rdLen, length(cross(bodyRayOrigin, rd)) / (R + globalRelief[4]));
  
  let stepLimit = 1024;
  var t = tEnter;
  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);
  var f = trace.x;
  var retryConservative = false;
  if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {
    return t;
  }
  for (var i = 0; i < stepLimit; i = i + 1) {
    var rate = trace.y * rdLen;
    if (trace.w < 0.5) {
      rate = min(rate, rdLen + sqrt(max(0.0, trace.y * trace.y - 1.0)) * tangentSpeed);
    }
    var globalSupportReach = trace.z / rdLen;
    let globalSupportRate = max(rate, globalRelief[6] * rdLen);
    if (f > 0.05 && globalSupportRate >= rdLen && globalSupportRate < 1e20
      && abs(f) / globalSupportRate > globalSupportReach) {
      rate = globalSupportRate;
      globalSupportReach = 1e30;
    }
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);
    let stepT = min(abs(f) / rate * factor, globalSupportReach);
    var tNext = min(t + stepT, tExit);
    let nextTrace = globalReliefTraceSample(ro + rd * tNext, rd, tangentSpeed);
    let fNext = nextTrace.x;
    // Equal-sign endpoint exclusion balls must overlap to certify the whole
    // enlarged segment. Otherwise retry the original safe step, not a root
    // bracket that could have jumped over an earlier terrain intersection.
    if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
      retryConservative = true;
      continue;
    }
    retryConservative = false;
    let tol = max(0.05, abs(tNext) * 1.0e-6);
    if (abs(fNext) <= tol) {
      return tNext;
    }
    if (f * fNext <= 0.0) {
      let denom = fNext - f;
      var tHit = tNext;
      if (abs(denom) > 1.0e-30) {
        tHit = t - f * (tNext - t) / denom;
      }
      tHit = clamp(tHit, tEnter, tExit);
      return tHit;
    }
    if (tNext >= tExit - 1.0e-12) { return miss; }
    t = tNext;
    f = fNext;
    trace = nextTrace;
  }
  return miss;
}
@compute @workgroup_size(1) fn checkMain(@builtin(global_invocation_id) id:vec3u) {
  if (id.x >= 8u) { return; }
  scenario=id.x; globalRelief[4]=-10000.0; globalRelief[5]=10000.0; globalRelief[6]=8.0;
  calls=0u;
  let a=referenceRoot(vec3f(0.0),vec3f(1.0,0.0,0.0),0.01,10.0);
  let ac=calls; calls=0u;
  let b=candidateRoot(vec3f(0.0),vec3f(1.0,0.0,0.0),0.01,10.0);
  results[id.x*2u]=vec4f(a,b,select(0.0,controlField(a),a>=0.0),select(0.0,controlField(b),b>=0.0));
  results[id.x*2u+1u]=vec4f(f32(ac),f32(calls),f32(id.x),1.0);
}
