# Ordinary Native Character Composition

Progress toward the complete platform goal, not full native game parity.
Supersedes the "ordinary actor not wired" status of the surface prerequisite.

## Implementation And Invariants

- `native/src/gfx/ray_init.rs` loads cooked-v5 mesh/pose/BVH and compiles the
  shared raster surface on the serialized warmup worker. The retained-time shader
  checklist has an actual `character` row; failures propagate visibly.
- `native/src/gfx/native_character.rs` owns pose, four-stream pass, full shadow
  BVH, stable rest-foot anchor and previous presented pose/matrices. Native Lab
  and Planet get an idle actor at a fixed WORLD spawn near the initial camera,
  not a camera-attached overlay. No new primitive shadow proxy or fake physics.
- `native/src/character/frame.rs` builds proper det+1 model columns
  `[forward cross up, up, -forward]`. Feet minus eye is subtracted in f64 before
  f32 upload. The positive raster Y and factor-two projection invert CURRENT Pro
  top-left rays (`ray_y_sign=-1`), not the obsolete primary draft's negative Y.
  Six unit tests cover off-center rays, rotated bases, metric near/far,
  orthonormal input and binary-exact local translations at Earth/1e12.
- `pro_frame.rs::encode_with_character` keeps ordinary `encode` compatible.
  After Atmosphere, preliminary Output creates the log-focus/scene inputs.
  Immutable copies feed visor SSR and occlusion. Raster loads HDR fx/Hit0/Hit2
  with a dedicated cleared Depth32, respects view rectangle, then final
  Output/DOF runs BEFORE post/presentation. Snapshot/depth targets are demand-
  allocated and owned by graph owner/revision/dimensions, not global scratch.
- Only selected G-buffer/fx resources gain render-attachment usage. Texture
  formats and shared shader source are unchanged. Borrowed sampled inputs never
  alias the raster MRTs. Graph admission still rejects foreign/stale targets.
- `scene_buffers.rs::upload_character` validates finite packet/device capacity,
  grows beyond the old256KiB placeholder and uploads AFTER ordinary scene upload.
  Shared ABI packs exact negative node count and triangle base(nodes*8), not a
  rounded negative capsule count. Full94,800 triangles own shadows. Ray primary
  triangle count stays zero: raster owns primary visibility, and native reflection
  LOD is explicitly not implemented yet.
- Previous camera, including position relative to CURRENT render origin,
  reaches both shared ray Output and post. Previously an always-invalid global
  correspondence flag erased even valid raster-character motion. Pose/camera
  history commits after queue submission; scene/resize/settings invalidations
  reset it. Ordinary mouse-look no longer discards correspondence every event.
- Native FPS now measures the uncapped wall-clock interval, not the capped
  simulation dt which incorrectly prevented readings below20FPS.

## Executed Evidence

Offline all-bin check and ordinary binary build pass. Rust31PASS/7 explicitly
ignored GPU tests; included Three pose/mixer/reference and original frozen
uniform writer checks pass with features disabled. New enabled-packet assertions
verify189599nodes,1516792triangle base and actual previous-camera flag/fields.
Shared shader assembly check passes; shader sources were not changed.

`native_pro_frame_gpu` explicitly executed on Vulkan and DX12 with SDK DXC:
ordinary Lab scene packet, production material loader/upload, owned native actor
and full Pro graph.128x96:149actor pixels;133floor pixels change with full BVH
on/off OUTSIDE actor coverage; final log focus/radiance/material finite.
Moving presented eye0.5m gives150actor pixels with nonzero velocity in FINAL
optical focus. Original117pixel reflection/foreign-owner/stale-revision controls
still pass. This is numerical integration evidence, not all-angle/game acceptance.

DX12/DXC additionally reveals an EXISTING unresolved first-frame repeatability
problem WITHOUT actor:12160-12208pixels change on repeated identical base frames.
Vulkan identical-base control has0changes; DX12 later silhouette diff can exceed
actor coverage. Do not interpret DX12's passing actor/shadow/motion witnesses as
deterministic full-frame parity. Default DX12 FXC visor-loop X3511 also remains
open from the prior checkpoint. Ordinary host here selected Vulkan.

CPU preparation benchmark (20 posed full-BVH frames, no draw/readback in timer):
92.637ms debug-opt0 ->4.926ms with ONLY `[profile.dev.package.gl-native] opt-level=2`.
Symbols/assertions retained, no fast-math/reduced model/topology/animation updates.
Other dependency/image profiles unchanged. This is not release FPS/GPU timing;
first CPU sample overlapped the earlier ordinary scene, so precise paired savings
remain unproven. Final ordinary window was tested without simultaneous GPU probes.

Actual Windows window1280x800, pixel_scale2, Lab/FOV120/exposure0.92:
opaque textured actor, dark visor, floor shadow inspected. Warm character stage
63.1-64.9ms, textures1.70-1.71s; HUD~87-89FPS versus old capped20 reading.
HUD is an observation, not a timestamped GPU/100Hz performance guarantee.
Menu exit checked. Held-key movement cannot be verified by the current Windows
UI tool (held keys unsupported); do not substitute an attempted key press for
movement acceptance.

## Limits And Next Work

This actor is idle/static; actual player controller, Jolt support contacts,
third-person/free switching, native reflection mesh/LOD, full scene/settings/XR/
rocket/water/world parity and production performance remain OPEN. No public web
change is needed for native-only code. Preserved primary remains read-only.

Cursor frame-math job0fb65f58 timed out300.836s with an out-of-scope mod.rs write.
Only the allowed frame.rs was reviewed/reused; no paid retry or worker mod.rs
merge. Coordinator repaired three invalid assertions (mirrored basis expectation,
f64-vs-f32 depth tolerance, unrepresentable1.6 offset at1e12), added orthonormal
admission and ran all tests. Codex Feynman read-only review found lost final
velocity; host history and explicit final-GPU witness fix it. Reviewer closed.
