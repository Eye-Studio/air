// One Jacobi PBF density iteration with GPU spatial hashing.
// Matches engine/water/pbf-reference.mjs kernel factors:
//   PBF_KERNEL.poly6Numerator / poly6DenominatorFactor = 315 / (64 π)
//   PBF_KERNEL.spikyNumerator / spikyDenominatorFactor = 45 / π
// Frozen positions; host barriers between entry points. Not a full fluid.
// Opt-in floor-film deposit inactive skips assemble at /*FLOOR_FILM_DEPOSIT_**/ markers
// (retired slots use position.w==0; default ABI/behavior unchanged when not assembled).

const SENTINEL: u32 = 0xffffffffu;
const F32_MAX: f32 = 3.4028234663852886e+38;
// Keep the solver near its origin; far spilled populations need separate rebasing.
const MAX_CELL_ABS: f32 = 4096.0;
const PI: f32 = 3.141592653589793;
const POLY6_COEFF: f32 = 315.0 / (64.0 * PI);
const SPIKY_COEFF: f32 = 45.0 / PI;
const FLAG_INVALID: u32 = 1u;

struct Params {
  count: u32,
  bucketCount: u32,
  maxVisits: u32,
  pressureStrength: f32, // offset12; optional dimensionless beta, zero is legacy
  h: f32,
  mass: f32,
  restDensity: f32,
  epsilon: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> positions: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> heads: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> next: array<u32>;
@group(0) @binding(4) var<storage, read_write> constraints: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> corrected: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> status: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> committed: array<vec4f>;

fn finite_f32(x: f32) -> bool {
  return abs(x) <= F32_MAX;
}

fn finite_vec3(v: vec3f) -> bool {
  return finite_f32(v.x) && finite_f32(v.y) && finite_f32(v.z);
}

fn flag_invalid() {
  atomicOr(&status[0], FLAG_INVALID);
}

fn global_invalid() -> bool {
  return atomicLoad(&status[0]) != 0u;
}

fn capacities_ok() -> bool {
  // Avoid entry-dependent browser codegen of early returns around arrayLength.
  // All capacity predicates remain mandatory, including length-only bindings.
  var valid = true;
  if (arrayLength(&status) < 4u) {
    valid = false;
  }
  if (params.bucketCount == 0u || arrayLength(&heads) < params.bucketCount) {
    valid = false;
  }
  if (arrayLength(&positions) < params.count) {
    valid = false;
  }
  if (arrayLength(&next) < params.count) {
    valid = false;
  }
  if (arrayLength(&constraints) < params.count) {
    valid = false;
  }
  if (arrayLength(&corrected) < params.count) {
    valid = false;
  }
  if (arrayLength(&committed) < params.count) {
    valid = false;
  }
  return valid;
}

fn scalars_ok() -> bool {
  if (!finite_f32(params.h) || params.h <= 0.0) {
    return false;
  }
  if (!finite_f32(params.mass) || params.mass <= 0.0) {
    return false;
  }
  if (!finite_f32(params.restDensity) || params.restDensity <= 0.0) {
    return false;
  }
  if (!finite_f32(params.epsilon) || params.epsilon < 0.0) {
    return false;
  }
  let h = params.h;
  let h2 = h * h;
  let h4 = h2 * h2;
  let h6 = h4 * h2;
  let h9 = h6 * h2 * h;
  let invRest = 1.0 / params.restDensity;
  let massOverRest = params.mass * invRest;
  let selfW = POLY6_COEFF * (h2 * h2 * h2) / h9;
  if (!finite_f32(h2) || h2 <= 0.0) {
    return false;
  }
  let beta = params.pressureStrength;
  // Reject subnormal authoring before arithmetic can flush it to legacy zero.
  let betaBits = bitcast<u32>(params.pressureStrength) & 0x7fffffffu;
  if (betaBits != 0u && betaBits < 0x00800000u) {
    return false;
  }
  if (!finite_f32(beta) || beta < 0.0 || beta > 0.01) {
    return false;
  }
  if (beta > 0.0) {
    let betaH2 = beta * h2;
    if (!finite_f32(betaH2) || !(betaH2 >= 1.17549435e-38)) {
      return false;
    }
  }
  if (!finite_f32(h6) || h6 <= 0.0) {
    return false;
  }
  if (!finite_f32(h9) || h9 <= 0.0) {
    return false;
  }
  if (!finite_f32(POLY6_COEFF) || !finite_f32(SPIKY_COEFF)) {
    return false;
  }
  if (!finite_f32(SPIKY_COEFF / h6) || SPIKY_COEFF / h6 <= 0.0) {
    return false;
  }
  if (!finite_f32(invRest) || invRest <= 0.0) {
    return false;
  }
  if (!finite_f32(massOverRest) || massOverRest <= 0.0) {
    return false;
  }
  if (!finite_f32(selfW) || selfW <= 0.0) {
    return false;
  }
  if (!finite_f32(params.mass * selfW) || params.mass * selfW <= 0.0) {
    return false;
  }
  return true;
}

fn params_ok() -> bool {
  return capacities_ok() && scalars_ok();
}

fn cell_hash(cell: vec3i) -> u32 {
  var h = bitcast<u32>(cell.x) * 73856093u;
  h = h ^ (bitcast<u32>(cell.y) * 19349663u);
  h = h ^ (bitcast<u32>(cell.z) * 83492791u);
  return h % params.bucketCount;
}

fn try_signed_cell(p: vec3f, cell: ptr<function, vec3i>) -> bool {
  if (!finite_vec3(p) || !finite_f32(params.h) || params.h <= 0.0) {
    return false;
  }
  let scaled = p / params.h;
  if (!finite_vec3(scaled)) {
    return false;
  }
  let f = floor(scaled);
  if (!finite_vec3(f)) {
    return false;
  }
  if (abs(f.x) > MAX_CELL_ABS || abs(f.y) > MAX_CELL_ABS || abs(f.z) > MAX_CELL_ABS) {
    return false;
  }
  *cell = vec3i(i32(f.x), i32(f.y), i32(f.z));
  return true;
}

fn poly6_from_r2(r2: f32, h2: f32, h9: f32) -> f32 {
  if (!(r2 >= 0.0) || r2 > h2) {
    return 0.0;
  }
  let diff = h2 - r2;
  return POLY6_COEFF * (diff * diff * diff) / h9;
}

// PBF eqs13-14 distribution stabilizer, not physical surface tension.
// sCorr = -beta*h^2*(W(r,h)/W(0.3h,h))^4, sharing lambda's m^2 units.
fn pressureCorrection(r2: f32, h2: f32) -> f32 {
  let beta = params.pressureStrength;
  if (beta == 0.0) { return 0.0; }
  if (!finite_f32(r2) || !finite_f32(h2) || r2 < 0.0 || h2 <= 0.0) {
    flag_invalid(); return 0.0;
  }
  if (r2 > h2) { return 0.0; }
  let t = 1.0 - r2 / h2;
  if (!finite_f32(t)) { flag_invalid(); return 0.0; }
  if (t < 0.0) { return 0.0; }
  let u = t / 0.91;
  let ratio = (u * u) * u;
  let ratio2 = ratio * ratio;
  let ratio4 = ratio2 * ratio2;
  let sCorr = -(beta * h2) * ratio4;
  if (!finite_f32(u) || !finite_f32(ratio) || !finite_f32(ratio4) || !finite_f32(sCorr)) {
    flag_invalid(); return 0.0;
  }
  return sCorr;
}

fn spiky_from_delta(delta: vec3f, r2: f32, h: f32, h2: f32, h6: f32) -> vec3f {
  if (r2 <= 0.0 || r2 > h2) {
    return vec3f(0.0);
  }
  let r = sqrt(r2);
  if (!finite_f32(r) || r <= 0.0) {
    return vec3f(0.0);
  }
  let t = h - r;
  let scale = -SPIKY_COEFF * (t * t) / h6 / r;
  return vec3f(scale * delta.x, scale * delta.y, scale * delta.z);
}

@compute @workgroup_size(64)
fn clearCells(@builtin(global_invocation_id) gid: vec3u) {
  if (arrayLength(&status) >= 4u && gid.x < 4u) {
    atomicStore(&status[gid.x], 0u);
  }
  if (params.bucketCount > 0u && gid.x < params.bucketCount && gid.x < arrayLength(&heads)) {
    atomicStore(&heads[gid.x], SENTINEL);
  }
  if (gid.x == 0u) {
    if (arrayLength(&status) < 4u) {
      return;
    }
    if (!params_ok()) {
      flag_invalid();
    }
  }
}

@compute @workgroup_size(64)
fn buildCells(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!params_ok()) {
    if (arrayLength(&status) >= 4u && i == 0u) {
      flag_invalid();
    }
    return;
  }
  if (global_invalid()) {
    return;
  }
  if (i >= params.count) {
    return;
  }
  /*FLOOR_FILM_DEPOSIT_BUILD_SKIP*/
  let p = positions[i].xyz;
  var cell = vec3i(0);
  if (!try_signed_cell(p, &cell)) {
    flag_invalid();
    return;
  }
  let bucket = cell_hash(cell);
  let oldHead = atomicExchange(&heads[bucket], i);
  next[i] = oldHead;
}

@compute @workgroup_size(64)
fn densityLambda(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!params_ok()) {
    if (arrayLength(&status) >= 4u && i == 0u) {
      flag_invalid();
    }
    return;
  }
  if (i >= params.count) {
    return;
  }
  if (global_invalid()) {
    return;
  }
  /*FLOOR_FILM_DEPOSIT_LAMBDA_SKIP*/

  let h = params.h;
  let h2 = h * h;
  let h4 = h2 * h2;
  let h6 = h4 * h2;
  let h9 = h6 * h2 * h;
  let invRest = 1.0 / params.restDensity;
  let massOverRest = params.mass * invRest;
  let pi = positions[i].xyz;
  var icell = vec3i(0);
  if (!try_signed_cell(pi, &icell)) {
    flag_invalid();
    return;
  }

  var rho = 0.0;
  var gradSelf = vec3f(0.0);
  var sumNeighborGradSq = 0.0;
  var degenerate = 0.0;
  var visits = 0u;

  for (var oz = -1; oz <= 1; oz++) {
    for (var oy = -1; oy <= 1; oy++) {
      for (var ox = -1; ox <= 1; ox++) {
        let targetCell = icell + vec3i(ox, oy, oz);
        var idx = atomicLoad(&heads[cell_hash(targetCell)]);
        var chainSteps = 0u;
        while (idx != SENTINEL) {
          if (visits >= params.maxVisits) {
            flag_invalid();
            return;
          }
          visits = visits + 1u;
          atomicAdd(&status[1], 1u);
          chainSteps = chainSteps + 1u;
          if (idx >= params.count || chainSteps > params.count) {
            flag_invalid();
            return;
          }
          let pj = positions[idx].xyz;
          var jcell = vec3i(0);
          if (!try_signed_cell(pj, &jcell)) {
            flag_invalid();
            return;
          }
          if (all(jcell == targetCell)) {
            let d = pi - pj;
            if (!finite_vec3(d)) {
              flag_invalid();
              return;
            }
            let r2 = dot(d, d);
            if (!finite_f32(r2) || r2 < 0.0) {
              flag_invalid();
              return;
            }
            let w = poly6_from_r2(r2, h2, h9);
            let contrib = params.mass * w;
            if (!finite_f32(w) || !finite_f32(contrib)) {
              flag_invalid();
              return;
            }
            rho = rho + contrib;
            if (idx != i) {
              if (r2 <= 1.0e-24) {
                degenerate = 1.0;
                atomicAdd(&status[3], 1u);
              }
              if (r2 > 0.0) {
                let gRaw = spiky_from_delta(d, r2, h, h2, h6);
                let g = massOverRest * gRaw;
                if (!finite_vec3(gRaw) || !finite_vec3(g)) {
                  flag_invalid();
                  return;
                }
                gradSelf = gradSelf + g;
                sumNeighborGradSq = sumNeighborGradSq + dot(g, g);
                if (!finite_vec3(gradSelf) || !finite_f32(sumNeighborGradSq)) {
                  flag_invalid();
                  return;
                }
              }
            }
          }
          let nxt = next[idx];
          if (nxt == idx) {
            flag_invalid();
            return;
          }
          idx = nxt;
        }
      }
    }
  }

  if (!finite_f32(rho) || !(rho > 0.0)) {
    flag_invalid();
    return;
  }
  let cRaw = rho * invRest - 1.0;
  if (!finite_f32(cRaw)) {
    flag_invalid();
    return;
  }
  var c = cRaw;
  if (c < 0.0) {
    c = 0.0;
  }
  let sumGradSq = sumNeighborGradSq + dot(gradSelf, gradSelf);
  let denom = sumGradSq + params.epsilon;
  if (!finite_f32(sumGradSq) || !finite_f32(denom)) {
    flag_invalid();
    return;
  }
  var lambda = 0.0;
  if (c != 0.0) {
    if (denom <= 0.0) {
      flag_invalid();
      return;
    }
    lambda = -c / denom;
    if (!finite_f32(lambda)) {
      flag_invalid();
      return;
    }
  }
  if (global_invalid()) {
    return;
  }
  constraints[i] = vec4f(rho, c, lambda, degenerate);
}

@compute @workgroup_size(64)
fn projectPositions(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!params_ok()) {
    if (arrayLength(&status) >= 4u && i == 0u) {
      flag_invalid();
    }
    return;
  }
  if (i >= params.count) {
    return;
  }
  if (global_invalid()) {
    return;
  }
  /*FLOOR_FILM_DEPOSIT_PROJECT_SKIP*/

  let h = params.h;
  let h2 = h * h;
  let h4 = h2 * h2;
  let h6 = h4 * h2;
  let massOverRest = params.mass / params.restDensity;
  let pi = positions[i].xyz;
  var icell = vec3i(0);
  if (!try_signed_cell(pi, &icell)) {
    flag_invalid();
    return;
  }
  let li = constraints[i].z;
  if (!finite_f32(li)) {
    flag_invalid();
    return;
  }

  var deltaP = vec3f(0.0);
  var visits = 0u;

  for (var oz = -1; oz <= 1; oz++) {
    for (var oy = -1; oy <= 1; oy++) {
      for (var ox = -1; ox <= 1; ox++) {
        let targetCell = icell + vec3i(ox, oy, oz);
        var idx = atomicLoad(&heads[cell_hash(targetCell)]);
        var chainSteps = 0u;
        while (idx != SENTINEL) {
          if (visits >= params.maxVisits) {
            flag_invalid();
            return;
          }
          visits = visits + 1u;
          atomicAdd(&status[2], 1u);
          chainSteps = chainSteps + 1u;
          if (idx >= params.count || chainSteps > params.count) {
            flag_invalid();
            return;
          }
          if (idx != i) {
            let pj = positions[idx].xyz;
            var jcell = vec3i(0);
            if (!try_signed_cell(pj, &jcell)) {
              flag_invalid();
              return;
            }
            if (all(jcell == targetCell)) {
              let d = pi - pj;
              let r2 = dot(d, d);
              if (!finite_vec3(d) || !finite_f32(r2)) {
                flag_invalid();
                return;
              }
              if (r2 == 0.0) {
                atomicAdd(&status[3], 1u);
              } else if (r2 <= h2) {
                let lj = constraints[idx].z;
                let gRaw = spiky_from_delta(d, r2, h, h2, h6);
                var coeff = massOverRest * (li + lj);
                if (params.pressureStrength != 0.0) {
                  coeff = massOverRest * (li + lj + pressureCorrection(r2, h2));
                }
                let add = coeff * gRaw;
                if (!finite_f32(lj) || !finite_f32(coeff) || !finite_vec3(gRaw) || !finite_vec3(add)) {
                  flag_invalid();
                  return;
                }
                deltaP = deltaP + add;
                if (!finite_vec3(deltaP)) {
                  flag_invalid();
                  return;
                }
              }
            }
          }
          let nxt = next[idx];
          if (nxt == idx) {
            flag_invalid();
            return;
          }
          idx = nxt;
        }
      }
    }
  }

  let outP = pi + deltaP;
  if (!finite_vec3(outP) || global_invalid()) {
    if (!finite_vec3(outP)) {
      flag_invalid();
    }
    return;
  }
  corrected[i] = vec4f(outP, positions[i].w);
}

// A separate phase sees the final global status after every candidate lane.
// Inputs remain immutable and output is all-or-nothing, without CPU readback.
@compute @workgroup_size(64)
fn commitPositions(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= params.count || i >= arrayLength(&positions) || i >= arrayLength(&committed)) {
    return;
  }
  if (arrayLength(&status) < 4u || !capacities_ok() || global_invalid()) {
    committed[i] = positions[i];
    return;
  }
  committed[i] = corrected[i];
}
