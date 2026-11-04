# Shared Skeletal Pose: Authored GPU Parity

## Actual Source Finding

Independent bounded character review confirmed the existing GPU mode is BVH
refit, NOT skeletal deformation. `engine/character/index.js::update` still
executes `bakeSkinnedFrame`/`skinVertices` for all visual positions/normals.
`rhi/character-pass.js::draw` uploads them and previous positions, while
`rhi/character-shadow-refit-pass.mjs::packPose/encode` separately packs/uploads
posed XYZ+UV. Existing refit output contains model-transformed positions but no
smooth normals/previous poses; it cannot simply replace local raster streams.

CPU data also feeds foot support, headlamp and bounds. Deleting the bake would
break those consumers. Existing bind preparation, fused CPU bounds, static UV
streams and cached refit topology are ALREADY implemented, not new proposals.
The terrain4x4-summary path was also checked against the central ledger and
abandoned BEFORE implementation because it was already cost-rejected.

## New Shared Core

Contract: `docs/character-gpu-skin-contract.md`.
`engine/character/skin-gpu-input.mjs` supplies defensive immutable-input packets:
64B per bind vertex, active mask, four palette indices/weights,144B pose uniform,
copied bone palette. Strict dimensions, finite/F32/affine/palette admission and
unshared buffers. Inactive indices canonicalize to zero. CPU default1e-4 weight
comparison is encoded before F32 conversion: F32(1e-4) is below the original JS
threshold and MUST remain inactive, not become equal to a GPU-rounded threshold.

`shaders/webgpu/character-skin.mjs` emits one small shared `skinMain` kernel:
original influence order/no renormalization, bindInverse then meshWorld, final
normal normalization and tightly packed XYZ outputs. No body placement or pose
history is smuggled into this kernel. Native assembler exports this SAME factory
to character-skin.wgsl; there is no second Rust shader algorithm. Neither game
host activates it yet. Limits:1,048,576vertices/65,536bones per packed owner.

## Actual Evidence

`tools/stage-character-skin-qa.mjs` loads real authored idle/run/jump FBX through
the existing Three/prepareCharacterModel path. Current CPU `skinVertices` with
ORIGINAL host matrices is the oracle, NOT only a conveniently quantized version.
F32 uniform rounding is measured separately. The baseline loader's existing
four-influence truncation and unsupported SpecularFactor texture warnings are
retained; this does not claim preservation of unsupported extra FBX influences.

Actual same Chrome/NVIDIA/Ampere check: three distinct65,691vertex poses plus
three synthetic threshold/zero-normal vertices,197,076vertex+normal records in
total, NaN poison/all outputs read/finite checks. Max position error
7.1835343797e-7m, max normal vector error2.2302015941e-7, below PREDECLARED1e-4
limits. Host matrix rounding alone max2.4755668232e-7m. Threshold case exact.
All GPU error counters0, maps/queue/buffers/device retired. No FPS/timing claim.
Tracked projection and input hashes: docs/evidence/character-skin-gpu-20261104.json.
Fourteen focused packer/source/authored-fixture tests pass, including explicit
Naga and every mask/ABI/ownership boundary. Offline Rust check passes in17.22s
with52existing warnings and the reused target cache. The generated native
character-skin.wgsl SHA matches the browser fixture's caa84cc7 shared source;
this is an export/build check, not activation in the native game.

Final full suite3031total/2989PASS/42skip/0fail50089.6612ms. Initial full suite
had two generated-directory snapshot failures because coordinator ran Cargo
in parallel with isolation tests; Cargo was terminal before the clean rerun.
No isolation assertion was weakened. Keep native generation and snapshot-based
assembly tests serial, even when otherwise independent source checks parallelize.

## Remaining Integration

Implement a demand-created RHI owner for shared bind/palette/posed buffers with
proper VERTEX/STORAGE usages, one pose preparation per submitted frame and both
raster/refit consumers. CPU/contact/headlamp fallback and certified bounds must
remain valid; no stalled GPU readback in gameplay. Previous GPU pose/model data
must advance only after accepted presentation, retaining independent eyes and
abort/reset/re-entry semantics. Actual visual silhouette/material/depth/motion
and CPU/GPU whole-frame A/B gates are REQUIRED before default/public promotion.
CPU bake/uploads are NOT removed by this core checkpoint. It is not an FPS fix,
native game parity or completion of the full engine/game/world goal.
