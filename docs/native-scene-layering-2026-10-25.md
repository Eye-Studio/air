# Native Scene And Camera Dependencies

## Regression And Fix

After player/orbit integration, `cargo check --all-targets --features native-jolt`
failed in scene-abi-probe, native-medium-bindings-probe and pro-trace-probe.
Shared `camera.rs` and `scene/planet.rs` referenced `crate::player`, which those
renderer-only tools intentionally do not import. Building only gl-native hid it.

`scene/player_shape.rs` now owns the authored native player radius0.36m and
height1.76m. `player.rs` reexports them; scene spawn no longer imports the live
controller. `camera.rs` owns pure ThirdPersonRig math, moved unchanged from
PlayerController. The browser-controller oracle test still compares all rig
values. Do not fix tools by pulling Jolt/animated gameplay into every probe.
This removes an inverted native dependency; it does not establish fully shared
browser/native player-definition authoring.

`native/tools/run-native.ps1 -CheckOnly` now checks all targets, including test
targets and every binary. BuildOnly/TestOnly/normal launch remain game-specific.
Actual offline all-target checks pass both feature-on and feature-off; wrapper
CheckOnly passes. Native suite66pass9ignored includes real Jolt and rig oracles.
Ordinary native window checked separately from these compile gates.
JS suite1348pass13skip. Ordinary Vulkan PID1744/window48040066 showed actor,
ring/limb and HUD46FPS with profiling disabled, then returned to menu. No runtime
ERROR/panic in `.air-agents/native-layering-stderr.log`. This is not a new FPS win.

## Rejected Glass Experiments

Preserve the accepted indexed Compose optimization from f22d9b08. None of the
following temporary edits remain in the main shader sources:

- Removing only Expand's528B base copy: Expand approximately7.90ms, whole Glass
  approximately19.19ms, but unrelated local phase changed3.34..3.54ms. Insufficient
  overall improvement vs accepted approximately19.58ms baseline; not shipped.
- Direct storage writes of complete parent result: approximately10.43..10.46ms
  Expand and21.68ms Glass, slower. Rejected; do not repeat it as an assumed win
  just because indexed Compose benefited from storage access.
- Prepared transmission miss reuse: approximately9.19ms Expand/19.76ms Glass,
  no improvement in this Orbit view. Rejected; no quality shortcut shipped.

Logs: `.air-agents/native-glass-expand-stderr.log`,
`native-glass-expand-stored-stderr.log`, `native-glass-prepared-stderr.log`.
These are live120-frame group/tile medians, not isolated numerical equivalence
or M4/DX12 claims. Experimental windows were closed intentionally before relink.
Next candidate is an explicit water-free compact Glass ABI, using the existing
immutable primaryWater=false contract, not another blanket memory-copy edit.
Cursor job `glass-dry-compact-20261025-v1-68e0a66b` completed481.636s/exit0,
four allowed files/no violations. Its isolated1392B record and numeric fixture
remain UNINTEGRATED/UNACCEPTED pending source review, actual GPU comparisons,
ordinary runtime and A/B timing. Unit report11pass2skip is worker evidence only.

## Publication

The accepted f22d9b08 runtime is confirmed on public HTTPS with clean build-info,
matching landing/game bundles and UI assets; see the Publication section in
`docs/glass-storage-composition-2026-10-25.md`. This native dependency checkpoint
does not claim a new public graphical fix or completed performance/backend goal.
