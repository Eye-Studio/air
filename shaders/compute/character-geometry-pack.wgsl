// Shared platform-neutral optional GPU geometry packing (raster48B + refit20N).
// Inputs: current/previous posed32B (position.w epoch, normal.w0), metadata, support.
// Outputs are NOT actor-model-transformed. Host seeds admission [epoch,1,0,0].
// Not gameplay-enabled; coordinator owns RHI/browser GPU acceptance.

struct CharacterSkinPosedVertex {
  position: vec4f,
  normal: vec4f,
}

struct CharacterGeometryParams {
  // x=fullCount y=compactCount z=sourceCapacity w=supportGroupCount
  counts: vec4u,
  // x=currentEpoch y=previousEpoch z=motionValid0|1 w=reserved0
  options: vec4u,
}

@group(0) @binding(0) var<storage, read> currentVertices: array<CharacterSkinPosedVertex>;
@group(0) @binding(1) var<storage, read> previousVertices: array<CharacterSkinPosedVertex>;
@group(0) @binding(2) var<storage, read> metadata: array<vec4u>;
@group(0) @binding(3) var<storage, read> supportOut: array<vec4f>;
@group(0) @binding(4) var<uniform> geom: CharacterGeometryParams;
@group(0) @binding(5) var<storage, read_write> rasterOut: array<f32>;
@group(0) @binding(6) var<storage, read_write> refitOut: array<f32>;
@group(0) @binding(7) var<storage, read_write> admission: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read> previousSupportOut: array<vec4f>;

const GEOM_MAX_VERTICES: u32 = 131072u;
const GEOM_SUPPORT_FINAL_VEC4S: u32 = 6u;
const GEOM_RASTER_STRIDE: u32 = 12u;
const GEOM_POSE_MAX_EPOCH: u32 = 16777215u;

fn geomFinite(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7f800000u) != 0x7f800000u;
}

fn geomFinite3(v: vec3f) -> bool {
  return geomFinite(v.x) && geomFinite(v.y) && geomFinite(v.z);
}

fn geomZeroBits(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7fffffffu) == 0u;
}

fn geomMarkInvalid() {
  if (arrayLength(&admission) >= 4u) {
    atomicOr(&admission[2], 1u);
  }
}

fn geomPoseOk(v: CharacterSkinPosedVertex, epoch: u32) -> bool {
  if (!geomFinite3(v.position.xyz) || !geomFinite3(v.normal.xyz)) { return false; }
  if (bitcast<u32>(v.position.w) != bitcast<u32>(f32(epoch))) { return false; }
  if (!geomZeroBits(v.normal.w)) { return false; }
  return true;
}

fn geomSupportFinalOk(c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f,
    lamp: vec4f, details: vec4f, epoch: u32) -> bool {
  if (!geomFinite3(c0.xyz) || !geomFinite3(c1.xyz) || !geomFinite3(c2.xyz) || !geomFinite3(c3.xyz)) {
    return false;
  }
  if (!geomZeroBits(c0.w) || !geomZeroBits(c1.w) || !geomZeroBits(c2.w)
      || bitcast<u32>(c3.w) != 0x3f800000u) { return false; }
  if (!geomFinite3(lamp.xyz) || !geomZeroBits(lamp.w)) { return false; }
  if (!geomFinite(details.x) || !geomFinite(details.y)) { return false; }
  if (bitcast<u32>(details.z) != bitcast<u32>(f32(epoch))) { return false; }
  if (!geomZeroBits(details.w)) { return false; }
  return true;
}

fn geomSupportOk() -> bool {
  let base = geom.counts.w;
  if (arrayLength(&supportOut) < base + GEOM_SUPPORT_FINAL_VEC4S) { return false; }
  if (!geomSupportFinalOk(supportOut[base], supportOut[base+1u], supportOut[base+2u],
      supportOut[base+3u], supportOut[base+4u], supportOut[base+5u], geom.options.x)) { return false; }
  if (geom.options.z == 1u) {
    if (arrayLength(&previousSupportOut) < base + GEOM_SUPPORT_FINAL_VEC4S) { return false; }
    if (!geomSupportFinalOk(previousSupportOut[base], previousSupportOut[base+1u], previousSupportOut[base+2u],
        previousSupportOut[base+3u], previousSupportOut[base+4u], previousSupportOut[base+5u], geom.options.y)) { return false; }
  }
  return true;
}

fn geomLayoutOk() -> bool {
  let fullCount = geom.counts.x;
  let compactCount = geom.counts.y;
  let sourceCapacity = geom.counts.z;
  let groupCount = geom.counts.w;
  let currentEpoch = geom.options.x;
  let previousEpoch = geom.options.y;
  let motionValid = geom.options.z;
  if (fullCount < 1u || fullCount > GEOM_MAX_VERTICES) { return false; }
  if (compactCount < 1u || compactCount > fullCount) { return false; }
  if (sourceCapacity < fullCount || sourceCapacity > GEOM_MAX_VERTICES) { return false; }
  if (groupCount != (fullCount + 63u) / 64u) { return false; }
  if (currentEpoch > GEOM_POSE_MAX_EPOCH || previousEpoch > GEOM_POSE_MAX_EPOCH) { return false; }
  if (motionValid > 1u || geom.options.w != 0u) { return false; }
  if (arrayLength(&currentVertices) < sourceCapacity) { return false; }
  if (motionValid == 1u && arrayLength(&previousVertices) < sourceCapacity) { return false; }
  if (arrayLength(&metadata) < sourceCapacity) { return false; }
  if (arrayLength(&rasterOut) < compactCount * GEOM_RASTER_STRIDE) { return false; }
  if (arrayLength(&refitOut) < fullCount * 5u) { return false; }
  if (arrayLength(&admission) < 4u) { return false; }
  if (!geomSupportOk()) { return false; }
  return true;
}

@compute @workgroup_size(64)
fn characterGeometryPack(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let fullCount = geom.counts.x;
  let compactCount = geom.counts.y;
  let dispatchCount = max(fullCount, compactCount);
  if (gid.y != 0u || gid.z != 0u || i >= dispatchCount) { return; }
  if (arrayLength(&admission) < 4u) { return; }

  // Exactly once per active invocation; omitted pack leaves processed=0 → finalize fail.
  atomicAdd(&admission[3], 1u);

  let layoutOk = geomLayoutOk();
  if (!layoutOk) {
    geomMarkInvalid();
    return;
  }

  let currentEpoch = geom.options.x;
  let previousEpoch = geom.options.y;
  let motionValid = geom.options.z;
  var laneBad = 0u;

  if (i < fullCount) {
    let cur = currentVertices[i];
    if (!geomPoseOk(cur, currentEpoch)) {
      laneBad = 1u;
    } else {
      let vertexMeta = metadata[i];
      if (vertexMeta.w != 0u) { laneBad = 1u; }
      let uv = vec2f(bitcast<f32>(vertexMeta.y), bitcast<f32>(vertexMeta.z));
      if (!geomFinite(uv.x) || !geomFinite(uv.y)) {
        laneBad = 1u;
      } else {
        // Refit20N: full XYZ then full UV; never actor-model transformed.
        let pBase = i * 3u;
        refitOut[pBase] = cur.position.x;
        refitOut[pBase + 1u] = cur.position.y;
        refitOut[pBase + 2u] = cur.position.z;
        let uBase = fullCount * 3u + i * 2u;
        refitOut[uBase] = uv.x;
        refitOut[uBase + 1u] = uv.y;
      }
    }
  }

  if (i < compactCount) {
    let vertexMeta = metadata[i];
    let src = vertexMeta.x;
    if (src >= fullCount || vertexMeta.w != 0u) {
      laneBad = 1u;
    } else {
      let cur = currentVertices[src];
      if (!geomPoseOk(cur, currentEpoch)) {
        laneBad = 1u;
      } else {
        let srcMeta = metadata[src];
        let uv = vec2f(bitcast<f32>(srcMeta.y), bitcast<f32>(srcMeta.z));
        if (!geomFinite(uv.x) || !geomFinite(uv.y) || srcMeta.w != 0u) {
          laneBad = 1u;
        } else {
          var prevPos = cur.position.xyz;
          if (motionValid == 1u) {
            let prev = previousVertices[src];
            if (!geomPoseOk(prev, previousEpoch)) {
              laneBad = 1u;
            } else {
              prevPos = prev.position.xyz;
            }
          }
          if (laneBad == 0u) {
            let o = i * GEOM_RASTER_STRIDE;
            rasterOut[o] = cur.position.x;
            rasterOut[o + 1u] = cur.position.y;
            rasterOut[o + 2u] = cur.position.z;
            rasterOut[o + 3u] = cur.normal.x;
            rasterOut[o + 4u] = cur.normal.y;
            rasterOut[o + 5u] = cur.normal.z;
            rasterOut[o + 6u] = uv.x;
            rasterOut[o + 7u] = uv.y;
            rasterOut[o + 8u] = prevPos.x;
            rasterOut[o + 9u] = prevPos.y;
            rasterOut[o + 10u] = prevPos.z;
            rasterOut[o + 11u] = 0.0;
          }
        }
      }
    }
  }

  if (laneBad != 0u) {
    geomMarkInvalid();
  }
}

@compute @workgroup_size(64)
fn characterGeometryFinalize(
  @builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) local: vec3u,
) {
  if (group.x != 0u || group.y != 0u || group.z != 0u || local.x != 0u) { return; }
  if (arrayLength(&admission) < 4u) { return; }

  let fullCount = geom.counts.x;
  let currentEpoch = geom.options.x;
  let epoch = atomicLoad(&admission[0]);
  let seededStatus = atomicLoad(&admission[1]);
  let invalid = atomicLoad(&admission[2]);
  let processed = atomicLoad(&admission[3]);

  // Host seed [currentEpoch,1,0,0] required. Zero processed (omitted pack) must fail.
  // Never publish success unless epoch/nonzero-seed/count/invalid all pass.
  var ok = 0u;
  if (epoch == currentEpoch
    && seededStatus == 1u
    && processed == fullCount
    && fullCount >= 1u
    && invalid == 0u
    && geom.options.w == 0u
    && geom.options.z <= 1u
    && currentEpoch <= GEOM_POSE_MAX_EPOCH
    && geomLayoutOk()) {
    ok = 1u;
  }
  atomicStore(&admission[1], select(1u, 0u, ok == 1u));
}
