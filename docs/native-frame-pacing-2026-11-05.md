# Native Background Frame Admission

## Source Finding And Change

`native/src/lib.rs` previously called update + request_redraw on every
`about_to_wait`, with `ControlFlow::Poll` restored inside update_frame. Focus loss
only cleared input. A covered or minimized native game could therefore keep
requesting frames while another application was being tested. This is a source
finding, not a measured explanation of Earth's slow shader or the failed prior
CPU-shadow A/B tail gate. That gate remains failed and must not be waived.

New CPU-only platform policy `native/src/frame_pacing.rs` admits independent
30 Hz background simulation and 10 Hz unfocused-visible redraw. Focused drawable
windows retain the existing unrestricted/vsync pacing. Occluded/zero-size windows
do not admit render frames; no-surface suspension waits without ticks. The host
records focus/occlusion/size before dispatch, applies `WaitUntil` deadlines and
guards every render_frame BEFORE mouse application, resizing or GPU frame work,
including unsolicited OS RedrawRequested events. Expired deadlines rebase from
actual time, not accumulated catch-up bursts. Restore/focus transitions admit
immediately. Suspension/replacement surfaces reset pacing, not actor/camera state.

Background physics still receives actual frame_dt through existing player/rocket
advance APIs. Camera's existing50ms delta clamp is unchanged; a33.33ms tick leaves
timer-jitter headroom. This is not a new physics integrator, deterministic replay
or a guarantee that an overloaded process advances wall time perfectly.

Independent review found hidden warmup polling and nonzero resize could bypass
the first version's frame guard. Corrected: hidden/zero-size ticks do not poll
warmup; resize events only retain the latest dimensions and a pending flag. Actual
GPU resize is coalesced before the next admitted frame. Already in-flight shader
compilation can still finish; this does not cancel driver work or promise zero
GPU activity during every lifecycle transition. Future independent GPU-surface
teardown must replace the current window-present proxy. Active XR compositor
pacing must remain independent of desktop mirror focus when integrated.

## Evidence And Limits

Gauss implemented only the pure pacing module, then independently reviewed host
integration and identified the two bypasses above. Coordinator integrated/fixed
lib.rs and added `tests/native-frame-pacing-host.test.mjs`.

Actual standalone `rustc --edition2021 --test native/src/frame_pacing.rs` executable:
13 deterministic tests pass (focus/visibility/deadline boundaries, irregular
callbacks, resume, no catch-up debt, independent redraw/tick admission). Three
Node host source-contract tests pass. Final offline `cargo check --manifest-path
native/Cargo.toml --bin gl-native` passes1.23s, existing56warnings. It validates
active generated WGSL through the normal build, not GPU pipelines/visuals.
Final complete Node suite3434tests/3379passed/55skipped/0failed,77445.2926ms.
It ran only after Cargo became terminal, preserving generated-source isolation.
Final independent review found no regression in hidden warmup/resize changes.

Original Windows process12132/window242943882 was NOT restarted, modified or
closed. One CIM process counter observation gave PercentProcessorTime15; one
targeted GPU3D counter gave UtilizationPercentage0. Initial Get-Counter produced
no usable measurement. These isolated observations do NOT establish contention,
continuously idle GPU or attribution of previous frame tails. No API/setting to
weaken Defender, no alternate quarantined-binary launch and no vendor profiler
installation. Native runtime A/B/focus/minimize/resume, mobile and XR acceptance
remain OPEN; this patch is source/compiler/unit-test evidence only.
