// Shared platform-neutral GPU current-pose foot-min + headlamp support.
// Semantic oracle: engine/character/index.js snapModelMatrixFeetUpOnly + getHeadlampPosition.
// Consumes corrected skinning posed vertices {position, normal} stride 32.
// Not gameplay-enabled; host/RHI integration and Vulkan sequential probe are coordinator-owned.

struct CharacterSkinPosedVertex {
  position: vec4f,
  normal: vec4f,
}

struct CharacterSupportParams {
  modelMatrix: mat4x4f,
  // xyz = unit up, w = targetFootHeight
  upTarget: vec4f,
  // x=vertexCount y=vertexCapacity z=headlampIndex w=groupCount
  counts: vec4u,
  // x=grounded 0|1, y=current pose epoch, zw=0
  options: vec4u,
  // x=normalOffset (0.07), yzw=0
  settings: vec4f,
}

@group(0) @binding(0) var<storage, read> posedVertices: array<CharacterSkinPosedVertex>;
@group(0) @binding(1) var<storage, read> supportDummy: array<vec4f>;
@group(0) @binding(2) var<uniform> support: CharacterSupportParams;
@group(0) @binding(3) var<storage, read_write> supportOut: array<vec4f>;

const SUPPORT_F32_MAX: f32 = 3.4028234663852886e38;
const SUPPORT_MAX_VERTICES: u32 = 131072u;
const SUPPORT_FINAL_VEC4S: u32 = 6u;

var<workgroup> supportSharedMin: array<f32, 64>;
var<workgroup> supportSharedStatus: array<u32, 64>;

fn supportFinite(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7f800000u) != 0x7f800000u;
}

fn supportFinite3(v: vec3f) -> bool {
  return supportFinite(v.x) && supportFinite(v.y) && supportFinite(v.z);
}

fn supportZeroBits(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7fffffffu) == 0u;
}

fn supportLayoutOk() -> bool {
  let vertexCount = support.counts.x;
  let vertexCapacity = support.counts.y;
  let headlampIndex = support.counts.z;
  let groupCount = support.counts.w;
  if (vertexCount < 1u || vertexCount > SUPPORT_MAX_VERTICES) { return false; }
  if (vertexCapacity < vertexCount || vertexCapacity > SUPPORT_MAX_VERTICES) { return false; }
  if (groupCount != (vertexCount + 63u) / 64u) { return false; }
  if (headlampIndex >= vertexCount) { return false; }
  if (support.options.x > 1u) { return false; }
  if (support.options.y > 16777215u || support.options.z != 0u || support.options.w != 0u) { return false; }
  if (!supportZeroBits(support.settings.y) || !supportZeroBits(support.settings.z)
    || !supportZeroBits(support.settings.w)) {
    return false;
  }
  if (!supportFinite(support.settings.x)) { return false; }
  let up = support.upTarget.xyz;
  let targetHeight = support.upTarget.w;
  if (!supportFinite3(up) || !supportFinite(targetHeight)) { return false; }
  let upLen2 = dot(up, up);
  if (!supportFinite(upLen2) || abs(upLen2 - 1.0) > 0.000002) { return false; }
  // Affine last row must be 0,0,0,1 (column-major).
  let c0 = support.modelMatrix[0];
  let c1 = support.modelMatrix[1];
  let c2 = support.modelMatrix[2];
  let c3 = support.modelMatrix[3];
  if (c0.w != 0.0 || c1.w != 0.0 || c2.w != 0.0 || c3.w != 1.0) { return false; }
  if (!supportFinite3(c0.xyz) || !supportFinite3(c1.xyz) || !supportFinite3(c2.xyz)
    || !supportFinite3(c3.xyz)) {
    return false;
  }
  if (arrayLength(&posedVertices) < vertexCapacity) { return false; }
  if (arrayLength(&supportOut) < groupCount + SUPPORT_FINAL_VEC4S) { return false; }
  return true;
}

// Project posed model-space point through modelMatrix onto up.
// Returns (height, status) with status=1 on non-finite / overflow.
fn supportProjectHeight(p: vec3f, hx: f32, hy: f32, hz: f32, ht: f32) -> vec2f {
  if (!supportFinite3(p)) { return vec2f(0.0, 1.0); }
  let ax = hx * p.x;
  let ay = hy * p.y;
  let az = hz * p.z;
  if (!supportFinite(ax) || !supportFinite(ay) || !supportFinite(az)) {
    return vec2f(0.0, 1.0);
  }
  let s0 = ax + ay;
  if (!supportFinite(s0)) { return vec2f(0.0, 1.0); }
  let s1 = s0 + az;
  if (!supportFinite(s1)) { return vec2f(0.0, 1.0); }
  let h = s1 + ht;
  if (!supportFinite(h)) { return vec2f(0.0, 1.0); }
  return vec2f(h, 0.0);
}

fn supportHeightAxes() -> vec4f {
  let up = support.upTarget.xyz;
  let m = support.modelMatrix;
  let hx = m[0].x * up.x + m[0].y * up.y + m[0].z * up.z;
  let hy = m[1].x * up.x + m[1].y * up.y + m[1].z * up.z;
  let hz = m[2].x * up.x + m[2].y * up.y + m[2].z * up.z;
  let ht = m[3].x * up.x + m[3].y * up.y + m[3].z * up.z;
  return vec4f(hx, hy, hz, ht);
}

fn supportReduceShared(lane: u32) {
  for (var stride = 32u; stride > 0u; stride /= 2u) {
    if (lane < stride) {
      supportSharedMin[lane] = min(supportSharedMin[lane], supportSharedMin[lane + stride]);
      supportSharedStatus[lane] = supportSharedStatus[lane] | supportSharedStatus[lane + stride];
    }
    workgroupBarrier();
  }
}

fn supportWriteFailedFinal(base: u32, minHeight: f32) {
  supportOut[base] = vec4f(0.0);
  supportOut[base + 1u] = vec4f(0.0);
  supportOut[base + 2u] = vec4f(0.0);
  supportOut[base + 3u] = vec4f(0.0);
  supportOut[base + 4u] = vec4f(0.0);
  let mh = select(0.0, minHeight, supportFinite(minHeight));
  supportOut[base + 5u] = vec4f(mh, 0.0, f32(support.options.y), 1.0);
}

@compute @workgroup_size(64)
fn characterSupportPartial(
  @builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) local: vec3u,
) {
  let lane = local.x;
  let gid = group.x;
  let groupCount = support.counts.w;
  // Dispatched groups beyond packer groupCount must not touch output or barriers with others.
  if (gid >= groupCount || group.y != 0u || group.z != 0u) { return; }

  let layoutOk = supportLayoutOk();
  var minH = SUPPORT_F32_MAX;
  var status = 0u;

  if (!layoutOk) {
    status = 1u;
    minH = 0.0;
  } else {
    let axes = supportHeightAxes();
    if (!supportFinite(axes.x) || !supportFinite(axes.y) || !supportFinite(axes.z)
      || !supportFinite(axes.w)) {
      status = 1u;
      minH = 0.0;
    } else {
      let vertexIndex = gid * 64u + lane;
      // Out-of-range lanes stay neutral and never dereference posed storage.
      if (vertexIndex < support.counts.x) {
        let vertex = posedVertices[vertexIndex];
        let p = vertex.position.xyz;
        let proj = supportProjectHeight(p, axes.x, axes.y, axes.z, axes.w);
        if (proj.y != 0.0 || !supportFinite3(vertex.normal.xyz)
            || bitcast<u32>(vertex.position.w) != bitcast<u32>(f32(support.options.y))
            || !supportZeroBits(vertex.normal.w)) {
          status = 1u;
        } else {
          minH = proj.x;
        }
      }
    }
  }

  supportSharedMin[lane] = minH;
  supportSharedStatus[lane] = status;
  workgroupBarrier();
  supportReduceShared(lane);

  if (lane == 0u) {
    // Never write past runtime length; suffix beyond groupCount+6 stays host-owned.
    if (arrayLength(&supportOut) <= gid) { return; }
    let outStatus = supportSharedStatus[0];
    let outMin = supportSharedMin[0];
    if (outStatus != 0u || !supportFinite(outMin)) {
      supportOut[gid] = vec4f(0.0, 1.0, f32(support.options.y), 0.0);
    } else {
      supportOut[gid] = vec4f(outMin, 0.0, f32(support.options.y), 0.0);
    }
  }
}

@compute @workgroup_size(64)
fn characterSupportFinalize(
  @builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) local: vec3u,
) {
  let lane = local.x;
  if (group.x != 0u || group.y != 0u || group.z != 0u) { return; }

  let layoutOk = supportLayoutOk();
  let groupCount = support.counts.w;
  var minH = SUPPORT_F32_MAX;
  var status = select(1u, 0u, layoutOk);

  if (layoutOk) {
    for (var i = lane; i < groupCount; i += 64u) {
      let partial = supportOut[i];
      if (partial.y != 0.0 || !supportFinite(partial.x)
        || bitcast<u32>(partial.z) != bitcast<u32>(f32(support.options.y))
        || !supportZeroBits(partial.w)) {
        status = 1u;
      } else {
        minH = min(minH, partial.x);
      }
    }
  } else {
    minH = 0.0;
  }

  supportSharedMin[lane] = minH;
  supportSharedStatus[lane] = status;
  workgroupBarrier();
  supportReduceShared(lane);

  if (lane != 0u) { return; }
  if (groupCount > (SUPPORT_MAX_VERTICES + 63u) / 64u
      || arrayLength(&supportOut) < groupCount + SUPPORT_FINAL_VEC4S) { return; }

  let base = groupCount;
  var finalStatus = supportSharedStatus[0];
  var finalMin = supportSharedMin[0];
  if (!layoutOk || finalStatus != 0u || !supportFinite(finalMin)) {
    supportWriteFailedFinal(base, finalMin);
    return;
  }

  let grounded = support.options.x == 1u;
  let targetHeight = support.upTarget.w;
  var delta = 0.0;
  if (grounded) {
    let raw = targetHeight - finalMin;
    if (!supportFinite(raw)) {
      supportWriteFailedFinal(base, finalMin);
      return;
    }
    delta = max(raw, 0.0);
  }
  if (!supportFinite(delta)) {
    supportWriteFailedFinal(base, finalMin);
    return;
  }

  var finalModel = support.modelMatrix;
  if (delta > 0.0) {
    let up = support.upTarget.xyz;
    let shift = up * delta;
    if (!supportFinite3(shift)) {
      supportWriteFailedFinal(base, finalMin);
      return;
    }
    let t = finalModel[3].xyz + shift;
    if (!supportFinite3(t)) {
      supportWriteFailedFinal(base, finalMin);
      return;
    }
    finalModel[3] = vec4f(t, 1.0);
  }

  let head = posedVertices[support.counts.z];
  let offset = support.settings.x;
  let localLamp = head.position.xyz + head.normal.xyz * offset;
  if (!supportFinite3(head.position.xyz) || !supportFinite3(head.normal.xyz)
    || !supportFinite(offset) || !supportFinite3(localLamp)) {
    supportWriteFailedFinal(base, finalMin);
    return;
  }
  // Guard before matrix multiplication: GPU overflow may saturate rather than
  // yielding Inf, so checking only the final value cannot prove safe arithmetic.
  for (var row = 0u; row < 3u; row++) {
    let bound = abs(finalModel[0][row]) * abs(localLamp.x)
      + abs(finalModel[1][row]) * abs(localLamp.y)
      + abs(finalModel[2][row]) * abs(localLamp.z) + abs(finalModel[3][row]);
    if (!supportFinite(bound) || bound > SUPPORT_F32_MAX / 64.0) {
      supportWriteFailedFinal(base, finalMin);
      return;
    }
  }
  let lamp4 = finalModel * vec4f(localLamp, 1.0);
  if (!supportFinite3(lamp4.xyz) || lamp4.w != 1.0) {
    supportWriteFailedFinal(base, finalMin);
    return;
  }

  supportOut[base] = finalModel[0];
  supportOut[base + 1u] = finalModel[1];
  supportOut[base + 2u] = finalModel[2];
  supportOut[base + 3u] = finalModel[3];
  supportOut[base + 4u] = vec4f(lamp4.xyz, 0.0);
  supportOut[base + 5u] = vec4f(finalMin, delta, f32(support.options.y), 0.0);
}
