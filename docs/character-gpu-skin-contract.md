# Shared Skeletal Pose Contract

This is real skeletal skinning, NOT the existing GPU BVH refit. Initial work
establishes a shared packer/kernel and actual authored-pose parity before RHI
integration. Do not claim CPU work removed, FPS improved, or native parity from
that prerequisite. Production defaults remain unchanged until lifecycle,
foot-support/headlamp/bounds and motion-history integration is complete.

## ABI

- Group0 binding0 readonly static vertices:64B each. WGSL struct fields
  `position:vec3f`, `mask:u32`, `normal:vec4f`, `indices:vec4u`, `weights:vec4f`.
  Positions/normals are existing prepared bind-space data, not raw FBX data.
- Binding1 readonly bones: `array<mat4x4f>`,64B each.
- Binding2 uniform144B: bindInverse matrix64B, meshWorld matrix64B,
  vertexCount u32, boneCount u32, two reserved zero u32.
- Binding3/4 read_write positions/normals as tightly packed `array<f32>` (XYZ,
  12B vertex). Model/body placement is NOT applied here: preserve the current
  CPU bake's meshWorld output, consumed later by the raster's model transform.
- `skinMain`, workgroup64; complete every valid vertex, no atomics/readbacks in
  the intended production path. Exact UVs/topology remain immutable elsewhere.

Preserve four-influence order, no weight renormalization, bindInverse then
meshWorld transforms and final normal normalization. Historical prepared bind
normal semantics stay unchanged. The default CPU weight test is double1e-4:
F32(1e-4) is BELOW that number. GPU comparison against F32(1e-4) would erroneously
include an influence! Therefore the static CPU packer encodes an exact active
mask from `!(weight < original JS threshold)`, not a rounded GPU threshold.
Reject nonfinite valid inputs and active indices outside the supplied palette.
Inactive indices need not be in range because they are never read.

## Packer API

`engine/character/skin-gpu-input.mjs`:
- `packSkinGpuBind(skinData,{boneCount,weightThreshold=1e-4})` -> owned
  Uint8Array64*N. Validate dimensions/finite prepared attributes/indices/weights,
  safe active indices, bounded counts. No retained mutable input references.
- `packSkinGpuPose({boneMatrices,bindMatrixInverse,matrixWorld,vertexCount})`
  -> `{bones:Float32Array,uniform:Uint8Array}`. Validate affine finite matrices,
  count/palette sizes, defensive F32 copies. Uniform counts match bone palette;
  reject F32 overflow and shared buffers. Reserved/padding words zero.

## Gates

Pack offset/mask/boundary/custom threshold/malformed/subarray/defensive-copy
tests; shared WGSL Naga; actual GPU full authored idle/run/jump poses. Predeclare
max position error0.0001m and max normal vector error0.0001 versus current CPU
skinVertices using ORIGINAL host matrices. Also report the F32 uniform-rounding
component separately; do not compare only against a conveniently quantized CPU
oracle. Zero/degenerate normals stay zero. Every output poisoned before dispatch,
read every position+normal, finite/completion checks and GPU errors/cleanup.

Later integration must preserve exact CPU contact/headlamp policy or provide
independently certified reductions, conservative bounds, unchanged UV/materials,
real shadow silhouette, per-eye motion and accepted-presentation-only previous
pose. Simply deleting the CPU bake or reusing transformed BVH positions would
break these contracts. Full/native/FPS/default acceptance remains OPEN.
