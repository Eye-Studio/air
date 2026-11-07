# Native Post Optical Input Policy

## Defect And Change

Native `OutputDof` already applies the aperture gather. For Smooth, the shared
post shader additionally blended22% of a small16-tap denoised color. This is
NOT another full-radius aperture or a complementary half-kernel. The extra
filter alters the completed optical input and is now explicitly suppressed
when that DOF pass actually executes. Other denoising/AA policy is unchanged.

`native/src/gfx/uniforms.rs` adds mandatory `PostDofInput::{Sharp,Defocused}` to
post packing. Defocused writes only post DOF_MODE=0; source settings, CoC,
motion, history and all other post words are untouched. Sharp preserves the
legacy requested mode, including sharp fallback while optional DOF is pending.

`ProFrameGraph::uses_dof_output` is the single predicate for final DOF dispatch
and renderer post policy: demand AND compiled pass availability. Renderer
snapshots the exact FrameOptions used for encoding and packs the policy only
after successful encoding. Missing demand/readiness cannot suppress fallback
processing; failed encoding cannot produce an allegedly defocused post frame.

The shared WGSL is unchanged. This does not integrate split-resolution DOF into
native, solve every bokeh artifact or establish browser/native visual parity.
Removing the small legacy denoiser can expose sparse sampling structure/noise;
ordinary game-image acceptance remains required before a release claim.

## Evidence

`native/src/gfx/scene_abi_tests.rs` verifies modes0..3, unchanged FrameState and
byte-equivalent remaining post words. Native CPU suite181pass/29ignored/0fail.
Standard gl-native debug build passes13.33s; no window was launched/restarted.

Actual `gfx::frame_targets::gpu_tests::native_post_gpu` ran separately on native
Vulkan and DX12 under6GiB/120s/4GiB-free/256MiB artifact guards.780 original
constant pixels, resized/partial tiles, actual velocity passes and undersized
binding rejection still pass. Structured33x19 HDR with nonzero CoC changes931
components under Sharp; Defocused preserves all2508 half components exactly.
Both validation scopes are clean. This is post-input behavior, not game FPS or
whole optical-chain acceptance.

`docs/evidence/native-post-optics-20261107/` retains raw scene/focus/post packets,
both uniform packets, actual WGSL, backend logs, binary/source hashes and source
snapshots. `tests/native-dof-post-policy.test.mjs` independently hashes and
decodes receipts, recomputes changed components and checks only one uniform
word differs. `tools/pack-native-post-evidence.mjs` reproduces packaging from
new guarded output directories; GPU test writes only when AIR_GPU_TEST_OUTPUT
names a new absolute directory. No security/driver settings were changed.

## Next Native Integration

The full split source is currently export/Naga only. The real safe seam is
after late rigid/character writes, before final Output in pro_frame.rs.
Required chain: raw fx -> separate source correction -> per-view DOF -> resolved
optics into scene/focus. Keep the earlier visor background snapshot unchanged.
The current storage-only ProImagePass contract cannot express sampled inputs,
samplers, mip views and per-view standalone uniforms; add a dedicated optional
owner rather than pretending the old pass can execute the new chain.
Use serialized optional preparation, atomic full-chain publication, retained
progress timings, sharp fallback, optical-history cuts and fenced retirement.
Native reactive-mask/history, runtime split execution, ordinary scene quality,
window/XR/mobile and full-goal acceptance remain open.
