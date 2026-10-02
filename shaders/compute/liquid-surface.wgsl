// Continuous SPH scalar + analytic-gradient surface field on a regular grid.
// Matches density spatial hashing budgets (signed cell floor(p/h), 27-cell walk).
// Host barriers between entry points. Not an opaque particle-ball renderer.

const SURFACE_SENTINEL: u32 = 0xffffffffu;
const SURFACE_F32_MAX: f32 = 3.4028234663852886e+38;
const SURFACE_MAX_CELL_ABS: f32 = 4096.0;
const SURFACE_MAX_SOLVER_ABS: f32 = 4096.0;
const SURFACE_PI: f32 = 3.141592653589793;
const SURFACE_POLY6_NUM: f32 = 315.0 / (64.0 * SURFACE_PI);
const SURFACE_FLAG_INVALID: u32 = 1u;
const SURFACE_HEADER_VEC4: u32 = 8u;
const SURFACE_VISIT_TOTAL_CAP: u32 = 1000000000u;
const SURFACE_MAX_COUNT: u32 = 8192u;
const SURFACE_MAX_BUCKETS: u32 = 65536u;
const SURFACE_MAX_VISITS: u32 = 4096u;
const SURFACE_MIN_DIM: u32 = 2u;
const SURFACE_MAX_DIM: u32 = 64u;
const SURFACE_MAX_NODES: u32 = 262144u;

// 80-byte uniform: five tightly packed vec4 words.
struct SurfaceParams {
  control: vec4u,          // count, bucketCount, maxVisits, nodeCount
  gridMinSupport: vec4f,   // min xyz, h
  stepVolume: vec4f,       // step xyz, particleVolume
  dimensions: vec4u,       // nx, ny, nz, 0
  options: vec4f,          // isoLevel, 0, 0, 0
}

@group(0) @binding(0) var<uniform> surfaceParams: SurfaceParams;
@group(0) @binding(1) var<storage, read> surfaceParticles: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> surfaceHeads: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> surfaceNext: array<u32>;
@group(0) @binding(4) var<storage, read_write> surfaceCandidate: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> surfaceStatus: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> surfacePublished: array<vec4f>;
@group(0) @binding(7) var<storage, read> surfaceFrozen: array<vec4f>;

fn surface_finite_f32(x: f32) -> bool {
  return abs(x) <= SURFACE_F32_MAX;
}

fn surface_finite_vec3(v: vec3f) -> bool {
  return surface_finite_f32(v.x) && surface_finite_f32(v.y) && surface_finite_f32(v.z);
}

fn surface_flag_invalid() {
  // Malformed short status: only write failure if word0 storage exists.
  if (arrayLength(&surfaceStatus) >= 1u) {
    atomicOr(&surfaceStatus[0], SURFACE_FLAG_INVALID);
  }
}

fn surface_global_invalid() -> bool {
  if (arrayLength(&surfaceStatus) < 1u) {
    return true;
  }
  return atomicLoad(&surfaceStatus[0]) != 0u;
}

fn surface_count() -> u32 { return surfaceParams.control.x; }
fn surface_bucket_count() -> u32 { return surfaceParams.control.y; }
fn surface_max_visits() -> u32 { return surfaceParams.control.z; }
fn surface_node_count() -> u32 { return surfaceParams.control.w; }
fn surface_h() -> f32 { return surfaceParams.gridMinSupport.w; }
fn surface_particle_volume() -> f32 { return surfaceParams.stepVolume.w; }
fn surface_iso() -> f32 { return surfaceParams.options.x; }
fn surface_grid_min() -> vec3f { return surfaceParams.gridMinSupport.xyz; }
fn surface_step() -> vec3f { return surfaceParams.stepVolume.xyz; }
fn surface_nx() -> u32 { return surfaceParams.dimensions.x; }
fn surface_ny() -> u32 { return surfaceParams.dimensions.y; }
fn surface_nz() -> u32 { return surfaceParams.dimensions.z; }

fn surface_grid_max() -> vec3f {
  let n = vec3f(
    f32(surface_nx() - 1u),
    f32(surface_ny() - 1u),
    f32(surface_nz() - 1u)
  );
  return surface_grid_min() + surface_step() * n;
}

fn surface_field_need() -> u32 {
  let nodes = surface_node_count();
  // Avoid u32 wrap when nodeCount is malformed; publish guards on array lengths too.
  if (nodes > (0xffffffffu - SURFACE_HEADER_VEC4)) {
    return 0xffffffffu;
  }
  return SURFACE_HEADER_VEC4 + nodes;
}

fn surface_solver_abs_ok(v: vec3f) -> bool {
  return abs(v.x) <= SURFACE_MAX_SOLVER_ABS
    && abs(v.y) <= SURFACE_MAX_SOLVER_ABS
    && abs(v.z) <= SURFACE_MAX_SOLVER_ABS;
}

fn surface_kernel_coeff() -> f32 {
  let h = surface_h();
  let h3 = h * h * h;
  return SURFACE_POLY6_NUM * surface_particle_volume() / h3;
}

fn surface_capacities_ok() -> bool {
  if (arrayLength(&surfaceStatus) < 4u) {
    return false;
  }
  let buckets = surface_bucket_count();
  let count = surface_count();
  let nodes = surface_node_count();
  if (buckets == 0u || arrayLength(&surfaceHeads) < buckets) {
    return false;
  }
  if (arrayLength(&surfaceParticles) < count) {
    return false;
  }
  if (arrayLength(&surfaceNext) < count) {
    return false;
  }
  if (arrayLength(&surfaceCandidate) < nodes) {
    return false;
  }
  let need = surface_field_need();
  if (arrayLength(&surfacePublished) < need) {
    return false;
  }
  if (arrayLength(&surfaceFrozen) < need) {
    return false;
  }
  return true;
}

fn surface_dims_ok() -> bool {
  let nx = surface_nx();
  let ny = surface_ny();
  let nz = surface_nz();
  if (nx < SURFACE_MIN_DIM || nx > SURFACE_MAX_DIM) {
    return false;
  }
  if (ny < SURFACE_MIN_DIM || ny > SURFACE_MAX_DIM) {
    return false;
  }
  if (nz < SURFACE_MIN_DIM || nz > SURFACE_MAX_DIM) {
    return false;
  }
  let product = nx * ny * nz;
  if (product != surface_node_count() || product > SURFACE_MAX_NODES || product == 0u) {
    return false;
  }
  return true;
}

fn surface_control_ok() -> bool {
  let count = surface_count();
  let buckets = surface_bucket_count();
  let maxVisits = surface_max_visits();
  if (count > SURFACE_MAX_COUNT) {
    return false;
  }
  if (buckets < 1u || buckets > SURFACE_MAX_BUCKETS) {
    return false;
  }
  if (maxVisits < 1u || maxVisits > SURFACE_MAX_VISITS) {
    return false;
  }
  return surface_dims_ok();
}

fn surface_scalars_ok() -> bool {
  let h = surface_h();
  let step = surface_step();
  let volume = surface_particle_volume();
  let iso = surface_iso();
  let gmin = surface_grid_min();
  if (!surface_finite_f32(h) || h <= 0.0) {
    return false;
  }
  if (!surface_finite_vec3(step) || step.x <= 0.0 || step.y <= 0.0 || step.z <= 0.0) {
    return false;
  }
  if (!surface_finite_f32(volume) || volume <= 0.0) {
    return false;
  }
  if (!surface_finite_f32(iso) || iso <= 0.0) {
    return false;
  }
  if (!surface_finite_vec3(gmin)) {
    return false;
  }
  let gmax = surface_grid_max();
  if (!surface_finite_vec3(gmax)) {
    return false;
  }
  if (!surface_solver_abs_ok(gmin) || !surface_solver_abs_ok(gmax)) {
    return false;
  }
  let dimensions = surfaceParams.dimensions.xyz;
  for (var axis = 0u; axis < 3u; axis++) {
    var previous = gmin[axis];
    for (var index = 1u; index < dimensions[axis]; index++) {
      let coordinate = gmin[axis] + step[axis] * f32(index);
      if (coordinate <= previous) { return false; }
      previous = coordinate;
    }
    if (abs(floor(gmin[axis] / h)) > SURFACE_MAX_CELL_ABS || abs(floor(gmax[axis] / h)) > SURFACE_MAX_CELL_ABS) { return false; }
  }
  let h3 = h * h * h;
  if (!surface_finite_f32(h3) || h3 <= 0.0) {
    return false;
  }
  let coeff = surface_kernel_coeff();
  if (!surface_finite_f32(coeff) || coeff <= 0.0) {
    return false;
  }
  let gradientBound = 6.0 * coeff / h;
  let count = f32(surface_count());
  if (!surface_finite_f32(6.0 * coeff) || !surface_finite_f32(gradientBound)
    || !surface_finite_f32(coeff * count) || !surface_finite_f32(gradientBound * count)) { return false; }
  if (!surface_finite_f32(SURFACE_POLY6_NUM) || SURFACE_POLY6_NUM <= 0.0) {
    return false;
  }
  return true;
}

fn surface_params_ok() -> bool {
  return surface_capacities_ok() && surface_control_ok() && surface_scalars_ok();
}

fn surface_publish_length_ok() -> bool {
  let need = surface_field_need();
  return arrayLength(&surfacePublished) >= need && arrayLength(&surfaceFrozen) >= need;
}

fn surface_cell_hash(cell: vec3i) -> u32 {
  var h = bitcast<u32>(cell.x) * 73856093u;
  h = h ^ (bitcast<u32>(cell.y) * 19349663u);
  h = h ^ (bitcast<u32>(cell.z) * 83492791u);
  return h % surface_bucket_count();
}

fn surface_try_signed_cell(p: vec3f, cell: ptr<function, vec3i>) -> bool {
  let h = surface_h();
  if (!surface_finite_vec3(p) || !surface_finite_f32(h) || h <= 0.0) {
    return false;
  }
  let scaled = p / h;
  if (!surface_finite_vec3(scaled)) {
    return false;
  }
  let f = floor(scaled);
  if (!surface_finite_vec3(f)) {
    return false;
  }
  if (abs(f.x) > SURFACE_MAX_CELL_ABS || abs(f.y) > SURFACE_MAX_CELL_ABS || abs(f.z) > SURFACE_MAX_CELL_ABS) {
    return false;
  }
  *cell = vec3i(i32(f.x), i32(f.y), i32(f.z));
  return true;
}

fn surface_support_inside_grid(p: vec3f) -> bool {
  let h = surface_h();
  if (!surface_finite_vec3(p) || !surface_finite_f32(h) || h <= 0.0) {
    return false;
  }
  let gmin = surface_grid_min();
  let gmax = surface_grid_max();
  let lo = p - vec3f(h, h, h);
  let hi = p + vec3f(h, h, h);
  if (!surface_finite_vec3(lo) || !surface_finite_vec3(hi)) {
    return false;
  }
  if (lo.x < gmin.x || lo.y < gmin.y || lo.z < gmin.z) {
    return false;
  }
  if (hi.x > gmax.x || hi.y > gmax.y || hi.z > gmax.z) {
    return false;
  }
  return true;
}

fn surface_node_ijk(index: u32) -> vec3u {
  let nx = surface_nx();
  let ny = surface_ny();
  let x = index % nx;
  let y = (index / nx) % ny;
  let z = index / (nx * ny);
  return vec3u(x, y, z);
}

fn surface_node_position(ijk: vec3u) -> vec3f {
  return surface_grid_min() + surface_step() * vec3f(f32(ijk.x), f32(ijk.y), f32(ijk.z));
}

fn surface_record_visit() -> bool {
  let prev = atomicAdd(&surfaceStatus[2], 1u);
  if (prev >= SURFACE_VISIT_TOTAL_CAP) {
    surface_flag_invalid();
    return false;
  }
  return true;
}

@compute @workgroup_size(64)
fn surfaceClearCells(@builtin(global_invocation_id) gid: vec3u) {
  // Lane0 owns word0 zero + validation; lanes1..3 only clear their words.
  // Heads may be cleared by any lane on distinct buckets.
  if (gid.x == 0u) {
    if (arrayLength(&surfaceStatus) >= 1u) {
      atomicStore(&surfaceStatus[0], 0u);
    }
  } else if (gid.x < 4u && gid.x < arrayLength(&surfaceStatus)) {
    atomicStore(&surfaceStatus[gid.x], 0u);
  }

  let buckets = surface_bucket_count();
  if (buckets > 0u && gid.x < buckets && gid.x < arrayLength(&surfaceHeads)) {
    atomicStore(&surfaceHeads[gid.x], SURFACE_SENTINEL);
  }

  if (gid.x == 0u) {
    if (arrayLength(&surfaceStatus) < 4u) {
      surface_flag_invalid();
      return;
    }
    if (!surface_params_ok()) {
      surface_flag_invalid();
    }
  }
}

@compute @workgroup_size(64)
fn surfaceBuildCells(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!surface_params_ok()) {
    if (i == 0u) {
      surface_flag_invalid();
    }
    return;
  }
  if (surface_global_invalid()) {
    return;
  }
  if (i >= surface_count()) {
    return;
  }

  let p = surfaceParticles[i].xyz;
  if (!surface_finite_vec3(p) || !surface_support_inside_grid(p)) {
    atomicAdd(&surfaceStatus[3], 1u);
    surface_flag_invalid();
    return;
  }

  var cell = vec3i(0);
  if (!surface_try_signed_cell(p, &cell)) {
    atomicAdd(&surfaceStatus[3], 1u);
    surface_flag_invalid();
    return;
  }

  let bucket = surface_cell_hash(cell);
  let oldHead = atomicExchange(&surfaceHeads[bucket], i);
  surfaceNext[i] = oldHead;
}

@compute @workgroup_size(64)
fn surfaceReconstruct(@builtin(global_invocation_id) gid: vec3u) {
  let nodeIndex = gid.x;
  if (!surface_params_ok()) {
    if (nodeIndex == 0u) {
      surface_flag_invalid();
    }
    return;
  }
  if (nodeIndex >= surface_node_count()) {
    return;
  }
  if (surface_global_invalid()) {
    return;
  }

  let node = surface_node_position(surface_node_ijk(nodeIndex));
  if (!surface_finite_vec3(node) || !surface_solver_abs_ok(node)) {
    surface_flag_invalid();
    return;
  }

  var ncell = vec3i(0);
  if (!surface_try_signed_cell(node, &ncell)) {
    surface_flag_invalid();
    return;
  }

  let h = surface_h();
  let invH = 1.0 / h;
  let coeff = surface_kernel_coeff();
  if (!surface_finite_f32(invH) || !surface_finite_f32(coeff) || coeff <= 0.0) {
    surface_flag_invalid();
    return;
  }

  var value = 0.0;
  var grad = vec3f(0.0);
  var visits = 0u;
  let count = surface_count();
  let maxVisits = surface_max_visits();

  for (var oz = -1; oz <= 1; oz++) {
    for (var oy = -1; oy <= 1; oy++) {
      for (var ox = -1; ox <= 1; ox++) {
        let targetCell = ncell + vec3i(ox, oy, oz);
        var idx = atomicLoad(&surfaceHeads[surface_cell_hash(targetCell)]);
        var chainSteps = 0u;
        while (idx != SURFACE_SENTINEL) {
          if (visits >= maxVisits) {
            surface_flag_invalid();
            return;
          }
          visits = visits + 1u;
          if (!surface_record_visit()) {
            return;
          }
          chainSteps = chainSteps + 1u;
          // Bound chain length by population; never scan all particles per node beyond budget.
          if (idx >= count || chainSteps > count) {
            surface_flag_invalid();
            return;
          }

          let p = surfaceParticles[idx].xyz;
          var jcell = vec3i(0);
          if (!surface_finite_vec3(p) || !surface_try_signed_cell(p, &jcell)) {
            surface_flag_invalid();
            return;
          }

          if (all(jcell == targetCell)) {
            let delta = node - p;
            if (!surface_finite_vec3(delta)) {
              surface_flag_invalid();
              return;
            }
            let r2 = dot(delta, delta);
            if (!surface_finite_f32(r2) || r2 < 0.0) {
              surface_flag_invalid();
              return;
            }
            let q2 = r2 * invH * invH;
            if (!surface_finite_f32(q2)) {
              surface_flag_invalid();
              return;
            }
            // Strict q² < 1; exact-cell hash aliases outside the kernel radius skip.
            if (q2 < 1.0) {
              let oneMinus = 1.0 - q2;
              let oneMinus2 = oneMinus * oneMinus;
              let w = coeff * oneMinus2 * oneMinus;
              let gScale = -6.0 * coeff * invH * oneMinus2;
              let g = gScale * (delta * invH);
              if (!surface_finite_f32(w) || !surface_finite_vec3(g)) {
                surface_flag_invalid();
                return;
              }
              value = value + w;
              grad = grad + g;
              if (!surface_finite_f32(value) || !surface_finite_vec3(grad)) {
                surface_flag_invalid();
                return;
              }
            }
          }

          let nxt = surfaceNext[idx];
          if (nxt == idx) {
            surface_flag_invalid();
            return;
          }
          idx = nxt;
        }
      }
    }
  }

  if (surface_global_invalid()) {
    return;
  }
  // Valid nodes include exact zeros when no particle contributes.
  surfaceCandidate[nodeIndex] = vec4f(value, grad.x, grad.y, grad.z);
  atomicAdd(&surfaceStatus[1], 1u);
}

@compute @workgroup_size(64)
fn surfacePublish(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) groups: vec3u) {
  // Separate phase after failure is final. Never introduce a new failure flag here:
  // parallel publication cannot safely OR status word0.
  let i = gid.x;

  // Short published/frozen: no partial-valid success path; copy frozen only where both fit.
  let lengthOk = surface_publish_length_ok();
  let failed = arrayLength(&surfaceStatus) < 4u
    || !surface_capacities_ok()
    || surface_global_invalid()
    || !lengthOk;

  if (failed) {
    // Invalid controls cannot determine the extent of rollback.
    let extent = min(arrayLength(&surfacePublished), arrayLength(&surfaceFrozen));
    for (var node = i; node < extent; node += groups.x * 64u) {
      surfacePublished[node] = surfaceFrozen[node];
    }
    return;
  }

  // Success: publish ALL candidates; lane0 writes the 8-vec4 header.
  if (i == 0u) {
    let nx = f32(surface_nx());
    let ny = f32(surface_ny());
    let nz = f32(surface_nz());
    surfacePublished[0] = vec4f(1.0, 1.0, nx, ny);
    surfacePublished[1] = vec4f(nz, surface_iso(), 0.0, 0.0);
    surfacePublished[2] = surfaceParams.gridMinSupport;
    surfacePublished[3] = surfaceParams.stepVolume;
    surfacePublished[4] = vec4f(0.0);
    surfacePublished[5] = vec4f(0.0);
    surfacePublished[6] = vec4f(0.0);
    surfacePublished[7] = vec4f(0.0);
  }

  if (i < surface_node_count()) {
    surfacePublished[SURFACE_HEADER_VEC4 + i] = surfaceCandidate[i];
  }
}
