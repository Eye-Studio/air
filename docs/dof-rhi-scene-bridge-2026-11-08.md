# Optical Scene RHI Bridge

## Production Flow

`rhi/webgpu.js` exposes explicit `prepareOpticalView`, `getOpticalViewStatus`
and `stageOpticalFrame`. Preparation is outside an active frame; repeated ready
specifications reuse the view. Extent/feature changes retire the old graph before
replacement. Readiness includes both the graph and character input owner, not
merely compiled shaders. Rejected input preparation is observed immediately even
while the old view is still retiring. Forced experimental transport rejects.

The presenter accepts `packet.render.opticalFrame` only for an exclusive real
mono frame with the character in the ray scene. It rejects stereo, compare,
generated frames, late rigid/character composition and absent RHI support before
beginning any RHI work. It publishes the ordinary scene/refit first, then stages
optical correspondence, then dispatches the view. Ordinary packets do not request
or create an optical view.

`engine/render/optical-frame-input.mjs` validates/copies the six epoch fields,
pixel-sample sequence and exact view-local reactive packets. Pose is borrowed
only for the immediate existing GPU input owner's stage call, not retained as
mutable frame state. Generation must agree; shared reactive storage rejects
without referencing an optional SharedArrayBuffer global.

Stage requires successful current-frame scene publication, prepared input/view
owners, negative integral full-BVH node metadata and an integral triangle offset.
Path tracing, generated frames, clouds and late layers reject. Scene mutation
after staging rejects. Before dispatch, actual f32 uniform extent/offset, target
extent, first-view slot and active reflection/Glossy demand must match admission.

The optical graph replaces ordinary scene dispatch for that packet, writing
actual frame scene/focus textures through `getOpticalOutputTargets`. No additional
target allocation or copy is introduced. Metering reads unexposed optical HDR,
not stale ordinary fxColor or exposure-scaled scene output. Existing motion blur
keeps explicit focus vectors, but post DOF/path-denoising are disabled and post
history weight is fresh. This is not the old multi-copy HDR gather.

## Submission And Failure

Only successful queue submission retires the private optical ticket, using the
graph validation-scope promise. The scope starts before graph dispatch, not
before the character owner's earlier writeBuffer calls; that owner still reports
submissionValidation as not-observed. Do not claim blanket GPU validation.

`abortFrame` tries every pre-submit cleanup, discards input/graph tickets and
clears encoder/frame even when a cleanup fails. It never discards submitted slots;
a synchronous post-submit retirement error quarantines optical admission for
owner recovery. An incomplete optical output cannot submit. Presenter failures,
including child beginFrame failure, call the abort boundary and preserve the
original error (or aggregate an independent cleanup error).

Disposal drains optical preparation and graph retirement before borrowed scene
buffers/targets/device leases. Device-loss-invalidated optical tickets do not
bypass the remaining cleanup. Existing refit CPU recovery remains supported.

## Evidence And Limits

Focused tests execute actual production RHI/presenter method bodies in VM with
mock GPU objects: ordering, immutable packets, no-work rejection, post policy,
pending disposal/rejection, loss and submitted-vs-unsubmitted abort behavior.
The shared input helper has six independent CPU tests. These are not real-GPU
RHI frame execution, rendered image or FPS measurements. Earlier real-GPU
component evidence remains in `docs/dof-presentation-bridge-2026-11-08.md`.
The checked full Node run passes 5,033 tests, with 38 skips and zero failures.
Five final focused retirement tests additionally cover optical-view fence
failure retaining borrowed resources. Production web build, offline native
Cargo check and shared pass assembly pass; existing warnings remain. Initial
failures were VM fixtures missing newly introduced RHI locals or extracting an
unclosed presenter try block; the fixtures now execute the intended boundaries.
Independent review found input-readiness, early promise-observation and beginFrame
error-boundary gaps; all three have regression controls and were corrected.

The game app does NOT yet request/prepare this path or emit opticalFrame packets.
It still must enable optical geometry before character update, snapshot afterward,
force full BVH even with shadows Off, bypass the legacy subset, and suppress late
raster only after complete admission. Automatic epoch/resize/reactive support and
physical-demand policy, in-flight scheduling, all three mode image quality,
world/water/glass/indirect/native/XR and game frame budgets remain open.
Ordinary screenshot duplicates remain OPEN; no production activation/deploy.
Preserve the full objective in `docs/platform-parity-goal.md`.
