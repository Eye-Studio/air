// Bounded geometric film sampler. Not wetting, physics, optics, or scene acceptance.
// Host MUST barrier between clearFilm, validateFilm, sampleFilm, publishFilm.
// ABI 32B: control(queryCount,depositCount,maxVisits,0), physical(radius,floorY,0,0).
// Records: queries(x,z,0,0), deposits(x,z,volume>normal,0), output(H,dHdx,dHdz,0).
// Kernel H=v*4/(pi R^2)*(1-r^2/R^2)^3; dH = v*(-6 scale t^2/R^2)*(dx,dz) inside disk.
// Dispatch: clear 1x64; validate ceil(max(q,n)/64); sample ceil(q/64); publish ceil(cap/64).
struct Params {
  control: vec4u,
  physical: vec4f,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> queries: array<vec4f>;
@group(0) @binding(2) var<storage, read> deposits: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> candidate: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> status: array<atomic<u32>, 4>;
@group(0) @binding(5) var<storage, read_write> published: array<vec4f>;
@group(0) @binding(6) var<storage, read> frozen: array<vec4f>;

const PI: f32 = 3.141592653589793;
const F32_MAX: f32 = 3.4028234663852886e38;
const F32_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const F32_EPS: f32 = 1.1920928955078125e-7;
const LOCAL: f32 = 4096.0;
const MIN_RADIUS: f32 = 1e-5;
const MAX_RADIUS: f32 = 1.0;
const MAX_QUERIES: u32 = 4096u;
const MAX_DEPOSITS: u32 = 8192u;
const MAX_WORK: u32 = 16777216u;

fn finite(v: f32) -> bool { return abs(v) <= F32_MAX; }
fn finite4(v: vec4f) -> bool { return all(abs(v) <= vec4f(F32_MAX)); }
fn fail() { atomicOr(&status[0], 1u); }

// Retain the rounding residual, especially for cancellation of opposite slopes.
fn wideAdd(a: vec2f, b: vec2f) -> vec2f {
  let sum = a.x + b.x;
  let middle = sum - a.x;
  let residual = (a.x - (sum - middle)) + (b.x - middle) + a.y + b.y;
  let high = sum + residual;
  return vec2f(high, residual - (high - sum));
}
fn wideMul(a: vec2f, b: vec2f) -> vec2f {
  let high = a.x * b.x;
  // WGSL fma need not retain the product rounding residual on every backend.
  let ah = bitcast<f32>(bitcast<u32>(a.x) & 0xfffff000u);
  let bh = bitcast<f32>(bitcast<u32>(b.x) & 0xfffff000u);
  let al = a.x - ah;
  let bl = b.x - bh;
  let low = ((ah * bh - high) + ah * bl + al * bh) + al * bl + a.x * b.y + a.y * b.x;
  return wideAdd(vec2f(high, 0.0), vec2f(low, 0.0));
}
fn wideDiv(a: vec2f, b: vec2f) -> vec2f {
  let high = a.x / b.x;
  let residual = wideAdd(a, -wideMul(vec2f(high, 0.0), b));
  return wideAdd(vec2f(high, 0.0), vec2f((residual.x + residual.y) / b.x, 0.0));
}
struct WideFilm { height: vec2f, gx: vec2f, gz: vec2f, hasSupport: bool }
fn wideFilm(query: vec4f, deposit: vec4f, radius: f32) -> WideFilm {
  let dx = wideAdd(vec2f(query.x, 0.0), vec2f(-deposit.x, 0.0));
  let dz = wideAdd(vec2f(query.y, 0.0), vec2f(-deposit.y, 0.0));
  let R2 = wideMul(vec2f(radius, 0.0), vec2f(radius, 0.0));
  let q = wideDiv(wideAdd(wideMul(dx, dx), wideMul(dz, dz)), R2);
  if (q.x > 1.0 || (q.x == 1.0 && q.y >= 0.0)) {
    return WideFilm(vec2f(0.0), vec2f(0.0), vec2f(0.0), false);
  }
  let t = wideAdd(vec2f(1.0, 0.0), -q);
  // pi's low word is the residual after its rounded f32 high word.
  let scale = wideDiv(vec2f(4.0, 0.0), wideMul(vec2f(PI, -8.742278000372475e-8), R2));
  let t2 = wideMul(t, t);
  let weighted = wideMul(vec2f(deposit.z, 0.0), wideMul(scale, t2));
  let gx = wideMul(vec2f(-6.0, 0.0), wideDiv(wideMul(weighted, dx), R2));
  let gz = wideMul(vec2f(-6.0, 0.0), wideDiv(wideMul(weighted, dz), R2));
  return WideFilm(wideMul(weighted, t), gx, gz, true);
}

fn workOk(q: u32, n: u32) -> bool {
  let denom = max(1u, n);
  return q <= MAX_WORK / denom;
}

fn localOk(x: f32, z: f32, radius: f32) -> bool {
  if (!finite(x) || !finite(z) || !finite(radius) || abs(x) > LOCAL || abs(z) > LOCAL) {
    return false;
  }
  return !(radius < 32.0 * F32_EPS * abs(x)) && !(radius < 32.0 * F32_EPS * abs(z));
}

fn queryOk(p: vec4f, radius: f32) -> bool {
  return finite4(p) && p.z == 0.0 && p.w == 0.0 && localOk(p.x, p.y, radius);
}

fn depositOk(p: vec4f, radius: f32) -> bool {
  return finite4(p) && p.w == 0.0 && finite(p.z) && p.z >= F32_MIN_NORMAL && localOk(p.x, p.y, radius);
}

fn paramsOk() -> bool {
  let q = params.control.x;
  let n = params.control.y;
  let visits = params.control.z;
  let r = params.physical.x;
  let floorY = params.physical.y;
  if (params.control.w != 0u || params.physical.z != 0.0 || params.physical.w != 0.0) { return false; }
  if (q < 1u || q > MAX_QUERIES || n > MAX_DEPOSITS || visits < 1u || visits > MAX_DEPOSITS
      || n > visits || !workOk(q, n)) { return false; }
  if (!finite(r) || r < MIN_RADIUS || r > MAX_RADIUS || !finite(floorY) || abs(floorY) > LOCAL) {
    return false;
  }
  let cap = arrayLength(&published);
  if (arrayLength(&queries) < q || arrayLength(&queries) > MAX_QUERIES) { return false; }
  if (arrayLength(&deposits) > MAX_DEPOSITS) { return false; }
  if (n > 0u && arrayLength(&deposits) < n) { return false; }
  if (cap < q || cap > MAX_QUERIES || arrayLength(&candidate) != cap
      || arrayLength(&frozen) != cap) { return false; }
  return true;
}


@compute @workgroup_size(64)
fn clearFilm(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i > 0u && i < 4u) { atomicStore(&status[i], 0u); }
  if (i != 0u) { return; }
  atomicStore(&status[0], 0u);
  if (!paramsOk()) { fail(); }
}

@compute @workgroup_size(64)
fn validateFilm(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let q = params.control.x;
  let n = params.control.y;
  if (atomicLoad(&status[0]) != 0u) { return; }
  if (!paramsOk()) { fail(); return; }
  let radius = params.physical.x;
  if (i < q) {
    if (i >= arrayLength(&queries) || !queryOk(queries[i], radius)) { fail(); return; }
    atomicAdd(&status[1], 1u);
  }
  if (i < n) {
    if (i >= arrayLength(&deposits) || !depositOk(deposits[i], radius)) { fail(); return; }
    atomicAdd(&status[2], 1u);
  }
}

@compute @workgroup_size(64)
fn sampleFilm(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let q = params.control.x;
  let n = params.control.y;
  if (atomicLoad(&status[0]) != 0u) { return; }
  if (!paramsOk() || atomicLoad(&status[1]) != q || atomicLoad(&status[2]) != n) { fail(); return; }
  if (i >= q) { return; }
  if (i >= arrayLength(&queries) || i >= arrayLength(&candidate)) { fail(); return; }
  let query = queries[i];
  let radius = params.physical.x;
  if (!queryOk(query, radius) || !finite(radius)) { fail(); return; }
  var height = 0.0;
  var dHdx = 0.0;
  var dHdz = 0.0;
  var sumH = vec2f(0.0);
  var sumX = vec2f(0.0);
  var sumZ = vec2f(0.0);
  for (var j = 0u; j < n; j++) {
    if (j >= arrayLength(&deposits)) { fail(); return; }
    let deposit = deposits[j];
    if (!depositOk(deposit, radius)) { fail(); return; }
    let k = wideFilm(query, deposit, radius);
    let termH = k.height.x;
    let termX = k.gx.x;
    let termZ = k.gz.x;
    if (!finite(termH) || !finite(termX) || !finite(termZ)) { fail(); return; }
    if (!finite(k.height.y) || !finite(k.gx.y) || !finite(k.gz.y)) { fail(); return; }
    if (k.hasSupport && termH < F32_MIN_NORMAL) { fail(); return; }
    if (k.hasSupport && query.x != deposit.x && abs(termX) < F32_MIN_NORMAL) { fail(); return; }
    if (k.hasSupport && query.y != deposit.y && abs(termZ) < F32_MIN_NORMAL) { fail(); return; }
    sumH = wideAdd(sumH, k.height);
    sumX = wideAdd(sumX, k.gx);
    sumZ = wideAdd(sumZ, k.gz);
    height = sumH.x + sumH.y;
    dHdx = sumX.x + sumX.y;
    dHdz = sumZ.x + sumZ.y;
    if (!finite(height) || !finite(dHdx) || !finite(dHdz)) { fail(); return; }
  }
  if (!finite(height) || !finite(dHdx) || !finite(dHdz)) { fail(); return; }
  candidate[i] = vec4f(height, dHdx, dHdz, 0.0);
  atomicAdd(&status[3], 1u);
}

@compute @workgroup_size(64)
fn publishFilm(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&published)) { return; }
  let q = params.control.x;
  let n = params.control.y;
  let accepted = paramsOk() &&
    atomicLoad(&status[0]) == 0u &&
    atomicLoad(&status[1]) == q &&
    atomicLoad(&status[2]) == n &&
    atomicLoad(&status[3]) == q;
  if (accepted) {
    if (i < q) { published[i] = candidate[i]; }
  } else if (i < arrayLength(&frozen)) { published[i] = frozen[i]; }
}
