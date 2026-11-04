# Character GPU Pose Owner Integration

Build on36787cd77; do not repeat the authored core gate. Initial integration
keeps CPU bake/contact/headlamp/bounds/history intact. It replaces current raster
pose uploads and the refit's duplicate posed XYZ+UV upload when explicitly
requested. This is not full CPU skin removal or default admission.

## Owner API

`rhi/character-skin-pose.mjs` exports async
`createCharacterSkinPoseOwner(device,{source=createCharacterSkinWGSL({validateOutput:true})}={})` and
`readCharacterSkinPose(publication,{device,encoder})`.

Owner methods: `encode(encoder,input)` -> opaque publication,
`afterSubmit(encoder)`, `abort(encoder)`, async idempotent `dispose()`.
Input `{source,pose,previousPositions}`:
- source is a stable object `{skinData,boneCount,uvs}`; immutable prepared bind
  ownership is snapshotted/cached per source, not mutable array identity caching.
- pose is the existing packSkinGpuPose argument object. Count/palette must match
  source. Snapshot all mutable matrices and previousPositions BEFORE writes.
- previousPositions is the full CPU PREVIOUS PRESENTED Float32 XYZ array. This
  initial owner never advances history itself, avoiding invented GPU commits.
- Static UVs are copied once to a5*N-float pose buffer at byteoffset12*N.
  Existing skinMain writes ONLY its first3*N floats. This buffer is both raster
  XYZ vertex stream and refit's existing XYZ-then-UV storage input.
- Normals are a separate3*N-float STORAGE|VERTEX buffer; previousPositions is
  separate3*N-float VERTEX buffer. Current position and normal buffers also COPY_SRC.
- The checked shader adds binding5 atomic status. Allocate4B STORAGE|COPY_DST|
  COPY_SRC, reset before each skin dispatch, expose it for the existing frame
  admission reduction. Bad positions/normals/indices MUST NOT reach display.
  Requires at least5 storage buffers per stage, matching refit capability.
- `readCharacterSkinPose` returns frozen `{positions,normals,previousPositions,
  pose,status,vertexCount}` GPU buffers, positions===pose, only for a genuine live
  publication on matching device+encoder. No raw/foreign/stale token admission.

Validate limits, source/palette/UV/previous shapes and all finite/affine inputs
before writes/dispatch. One encode per live encoder/frame; no overlapping
unsubmitted frames. Same publication is consumed by both eyes and refit.
Shared bind/UV data uploads ONCE; bones/uniform/previous upload once per encoded
frame. No CPU copy of current posed XYZ/normal streams. Explicit descriptors,
compile/error-scope checks, partial-create cleanup and drain-before-destroy.
No GPU readback in this owner. Tests are mock lifecycle/ABI checks, not GPU proof.

## Consumers And Host

Coordinator owns index.js, app/modules, RHI/refit/raster integration. Worker owns
only pose owner module and tests. Raster must preserve source topology (no
compact-remap indexing into unremapped GPU arrays). Refits borrow pose storage,
never destroy it, and skip their CPU posed-buffer write. CPU pack/preflight is
still retained for the existing arithmetic/contact/fallback contract. Legacy
path is unchanged.
RHI consumes the publication before submission, then invalidates its CPU token
after submit or abort; queue-ordered buffers stay alive until drained disposal.
Rejected retirement fences retain buffers and allow explicit retirement retry;
they never prove borrowed GPU work completed. Preflight getters cannot reenter.

Loopback framePerf+characterGpuSkinning explicit opt-in/defaultOFF. Preserve
CPU fallback and reset correspondence on failed optional skin preparation.
Actual images, both eyes/history and borrowed-buffer lifetime tests required
before acceptance; CPU bake still active, no FPS savings claim at this stage.
