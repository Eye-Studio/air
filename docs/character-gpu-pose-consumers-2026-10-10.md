# GPU Character Pose Consumer Gates

Latest: docs/character-geometry-raster-2026-10-11.md. Real optional pose/geometry
owner now feeds actual character raster/indirect draws and both GPU models;
source UV/front-low-above/depth/velocity verified in isolated browser QA.
Default game remains CPU. Full BVH/ray prefix/headlamp/exposure/lens/PRESENTED
graph, ordinary FPS/M4/native acceptance remain open. Old missing producer/RHI
gates below are superseded by linked pose/browser evidence, not pending anew.

Measured current fixed Lake character CPU subset2.50ms; this includes more than
skinning. GPU migration is not a promised2.50ms or total-frame saving. Kernel
candidate delegated to Cursor31591fb8 independently of coordinator acceptance.
No host changes/default enablement at this checkpoint.

## Current Ownership

engine/character/skinning.mjs owns immutable bind-space data and full CPU blend.
engine/character/index.js update advances mixer/skeleton then bakes full pose.
The baked model coordinates include bind inverse and skinnedMesh.matrixWorld;
the actor-facing camera-relative modelMatrix is a separate subsequent transform.
Do not apply that second transform twice or upload global planet coordinates.

Actual consumers in index.js:
- update snapModelMatrixFeetUpOnly scans ALL current positions, adjusts modelMatrix
  along support up. A GPU-only pose cannot leave this on stale CPU positions.
- getHeadlampPosition uses fixed rest-selected headlampVertex/current normal,
  7cm offset and final modelMatrix. Skinning that single vertex on CPU is possible,
  but must share the same final foot correction and coordinate convention.
- getShadowGpuInput returns full current positions/UVs/model for GPU BVH refit;
  buildShadowBvh is the CPU fallback. Preserve full real silhouette/topology.
- buildDrawState/createViewDrawState provide current/previous posed positions,
  normals/UVs and immutable upload-token identities across eyes.
- commitPresentedPose/resetMotionCorrespondence manage PREVIOUS PRESENTED pose,
  not previous simulation update. Generated/skipped frames cannot advance history.
- buildRayMesh consumes positions/UVs/indices/model. Reflection/ray geometry must
  remain coherent with raster and full-shadow pose; no stale CPU proxy.
- initial profile/foot/headlamp selection and remeasureProfile require CPU rest
  measurements, but are not reasons for recurring full pose readback.

## Integration Order

1. Validate shared immutable/frame packet and actual WGSL numerical dispatch
   against existing CPU semantics using actual idle/run/jump skin data. Float32
   arithmetic is not CPU-double bitwise parity. Include zero/inactive weights,
   rotations/scales and finite/overflow rejection; never silently renormalize.
2. GPU pose output feeds retained raster current/previous and BVH leaf packing
   directly in the SAME encoder. No per-frame full static/pose upload/readback.
3. Resolve full-mesh posed foot-min reduction before final transform consumers.
   Use coherent GPU final-model/headlamp state in ray/raster/light bindings; a
   delayed readback or rest-foot assumption is not equivalent to current snap.
   Gameplay/Jolt authoritative position remains CPU/world-owned.
4. Keep CPU fallback explicit until submission failure/loss, stereo/compare,
   scene transition and presented-history reset gates pass. Immutable revisions
   own static uploads; array identity does not authenticate mutable data.
5. Measure CPU+GPU total with matched ordinary scenes on RTX and M4, all effects
   enabled; check feet, headlamp, full animated shadows/reflections and blur.
   Only then enable/deploy. Native shares packet/kernel, not a separate algorithm.

Optional skinning and support cores now have actual Vulkan numerical evidence:
docs/character-skinning-probe-2026-10-10.md and character-gpu-support-2026-10-10.md.
Skin/support chain and optional bounded RHI owner now verified independently.
Open: full consumer agreement/game wiring, real M4 performance and native parity.
No feature-completion claim.

## Reviewed Host Seams

Codex air_platform James completed read-only selected-checkout audit, no runtime
claim. Source seams verified for integration; details are bytes unless stated:
- rhi/character-pass.js compact/remapped raster stride48: position0/normal12/UV24/
  prevPosition32. GPU pose stride32 is NOT bulk-copy compatible; use GPU packing
  with immutable remap or coordinated storage/layout change.
- Raster uniform512B model64/previousModel384; previousView320, motionValid456.
  COPY_DST already present; final/previous GPU-model copies can preserve ABI.
- rhi/character-shadow-refit-pass.mjs input20Nbytes: XYZ0, UV12N; uniform96B
  model0/shape64/phase80. Need GPU packing or binding change for padded pose,
  plus final-model publication into all level uniforms and GPU admission status.
- env/browser/app.js headlamp mount drives CPU exposure/auto-ISO, lens visibility
  AND light packing. rhi/webgpu-uniforms.js exposure84/lampXYZ128/intensity140/
  lensIntensity300/direction368/cone380. Patching only XYZ leaves optics stale.
- engine/character/ray-lod.js/buildRayMesh still CPU-selected transformed triangle
  prefix; ray-character.js traceCharacter consumes prefix, NOT full shadow BVH.
  GPU shadow refit alone therefore does not migrate reflection geometry.
- Scene character storage prefix0/capsules524288/BVH525056. BVH triangle base
  525056+32*nodeCount, stride64/XYZ0..32/UV36..56. Partition producer ownership;
  CPU prefix uploads must not overwrite GPU data.
- Current model-dependent sphere/capsules/plane follow foot snap in index.js.
  Player/profile lighting anchor is separate. Coherent migration cannot publish
  stale model-derived state. Jolt gameplay authority stays CPU/world-owned.
- rhi/webgpu.js setScene schedules producer before ray/raster; override per-eye
  uniforms AFTER host writes and BEFORE draw. Presented-history commit only
  after frame admission; skipped/generated frames cannot advance GPU history.
