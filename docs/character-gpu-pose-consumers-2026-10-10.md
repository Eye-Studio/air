# GPU Character Pose Consumer Gates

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

Open: kernel GPU numerical proof, RHI resource/lifetime integration, full consumer
agreement, real M4 performance and native parity. No feature-completion claim.
