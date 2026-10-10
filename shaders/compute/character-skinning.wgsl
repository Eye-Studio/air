// Shared platform-neutral character GPU skinning kernel.
// Semantic oracle: engine/character/skinning.mjs skinVertices.
// Bind normals already include upstream point-style bind prep; do not re-bind.
// Operates in local/model coordinates — callers must not pass planet-scale floats.

struct CharacterSkinStaticVertex {
  bindPosition: vec4f,
  bindNormal: vec4f,
  skinWeight: vec4f,
  skinIndex: vec4u,
}

struct CharacterSkinFrameParams {
  bindMatrixInverse: mat4x4f,
  matrixWorld: mat4x4f,
  // x=vertexCount y=boneCount z=vertexCapacity w=boneCapacity
  counts: vec4u,
  // x=CPU threshold rounded upward; y=current pose epoch (exact f32 integer)
  misc: vec4f,
}

struct CharacterSkinPosedVertex {
  position: vec4f,
  normal: vec4f,
}

@group(0) @binding(0) var<storage, read> staticVertices: array<CharacterSkinStaticVertex>;
@group(0) @binding(1) var<storage, read> boneMatrices: array<mat4x4f>;
@group(0) @binding(2) var<uniform> frame: CharacterSkinFrameParams;
@group(0) @binding(3) var<storage, read_write> posedVertices: array<CharacterSkinPosedVertex>;

fn skinApplyPoint(m: mat4x4f, p: vec3f) -> vec3f {
  return (m * vec4f(p, 1.0)).xyz;
}

fn skinApplyDir(m: mat4x4f, n: vec3f) -> vec3f {
  return (m * vec4f(n, 0.0)).xyz;
}

fn skinNormalize(n: vec3f) -> vec3f {
  // Scale before squaring: finite f32 vectors can overflow dot(n,n).
  let scale = max(abs(n.x), max(abs(n.y), abs(n.z)));
  if (scale == 0.0) { return vec3f(0.0); }
  let scaled = n / scale;
  return scaled / sqrt(dot(scaled, scaled));
}

fn skinCapacityValid() -> bool {
  let vertexCount = frame.counts.x;
  let boneCount = frame.counts.y;
  let vertexCapacity = frame.counts.z;
  let boneCapacity = frame.counts.w;
  return vertexCount > 0u
    && (bitcast<u32>(frame.misc.y) & 0x7f800000u) != 0x7f800000u
    && frame.misc.y >= 0.0 && frame.misc.y <= 16777215.0
    && floor(frame.misc.y) == frame.misc.y
    && boneCount > 0u
    && vertexCapacity >= vertexCount
    && boneCapacity >= boneCount
    && arrayLength(&staticVertices) >= vertexCapacity
    && arrayLength(&posedVertices) >= vertexCapacity
    && arrayLength(&boneMatrices) >= boneCapacity;
}

@compute @workgroup_size(64)
fn characterSkin(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!skinCapacityValid() || i >= frame.counts.x || i >= frame.counts.z) {
    return;
  }

  let v = staticVertices[i];
  let px = v.bindPosition.xyz;
  let nx = v.bindNormal.xyz;
  var sk = vec3f(0.0);
  var sn = vec3f(0.0);
  let threshold = frame.misc.x;
  let boneCount = frame.counts.y;

  // Deterministic ownership: only this invocation writes posedVertices[i].
  for (var j = 0u; j < 4u; j++) {
    let w = v.skinWeight[j];
    if (w < threshold) { continue; }
    let boneIndex = v.skinIndex[j];
    // Host preflight rejects this packet; never publish a partially skinned pose.
    if (boneIndex >= boneCount) { return; }
    let bm = boneMatrices[boneIndex];
    sk += skinApplyPoint(bm, px) * w;
    sn += skinApplyDir(bm, nx) * w;
  }

  let tb = skinApplyPoint(frame.bindMatrixInverse, sk);
  let tn = skinApplyDir(frame.bindMatrixInverse, sn);
  let wp = skinApplyPoint(frame.matrixWorld, tb);
  let wn = skinApplyDir(frame.matrixWorld, tn);
  let n = skinNormalize(wn);
  posedVertices[i] = CharacterSkinPosedVertex(vec4f(wp, frame.misc.y), vec4f(n, 0.0));
}
