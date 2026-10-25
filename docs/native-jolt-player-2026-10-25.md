# Native Lab Jolt Player

## Implementation

`native/src/player.rs` and `player/animation.rs` reuse the portable controller
and animation-state math from the preserved primary checkout. The Node reference
tools execute production browser code for comparison; these are still two
implementations checked by an oracle, not one authored cross-language kernel.

`native/src/player/gameplay.rs` owns a Lab-only `GamePlayer`: one real Jolt world,
120 Hz fixed steps, retained fractional time, bounded 250 ms frame admission,
edge-triggered jump and a successful-step counter. Invalid input and solver
failures propagate to the host. Stalls discard catch-up rather than integrating
an unbounded queue. Free mode disconnects movement and queued jumps, not physics.
Jolt alone integrates gravity and contacts. Support queries only classify
grounding; they never overwrite solver positions or velocities. The legacy
controller `snap_to_surface` is used by reference tests, not this gameplay path.

The Lab authors parallel collider roles in `scene/lab_room.rs`: floor=3,
walls/ceiling/fixtures=4. GPU box layout is unchanged. Player sphere=1 and props=2
are assigned explicitly, not inferred from object dimensions or names. The
current player collider is a sphere, not an articulated body/capsule.

`physics/player-settings.cpp` uses the exact pinned Jolt 5 headers and matching
Release defines. It sets/readbacks penetration slop 0.001 m and owns a typed
contact listener. Added AND Persisted contacts involving role1 have restitution
zero, including contacts with bouncy props. The listener detaches before deletion
and physics-system teardown. Roles survive rebase. Other restitution multipliers
have NOT been ported by this change. No guessed C++ structure offsets are used.

The gameplay snapshot contains f64 feet/up/facing, animation clip samples and
current/previous prop positions. `gfx/native_character.rs` consumes those samples;
`gfx/renderer.rs` rebases solver sphere positions before f32 upload. Generic GPU
passes receive no live physics objects. Unsupported scenes retain the prior idle
actor, not fake Jolt movement.

`main.rs` wires WASD, Shift sprint, Space jump and C camera switching. Mouse/right
arrow yaw signs match screen-right; free Shift+arrows roll. Focus loss clears
held input. Follow camera uses the shared controller rig. Mode changes invalidate
history without rebuilding the world. Lab height uses vertical Y, not distance
from the global origin. Lab default yaw looks into the room.

## Reproduction And Evidence

The ordinary launcher explicitly enables Jolt; Cargo default features remain off:

```powershell
pwsh -NoProfile -File native/tools/run-native.ps1 -LibClangPath <libclang-directory>
pwsh -NoProfile -File native/tools/run-native.ps1 -TestOnly -LibClangPath <libclang-directory>
pwsh -NoProfile -File native/tools/run-native.ps1 -NoJolt -TestOnly
node native/tools/validate-pro-passes.mjs
```

`native-toolchain.ps1` discovers installed CMake/MSVC/SDK paths and restores the
caller's environment. It does not install dependencies or edit global settings.
`run-jolt-probe.ps1` shares this helper. Keep one heavy build/GPU run at a time.

Current tests: feature-on 47 PASS/7 ignored; feature-off 40 PASS/7 ignored.
Production browser oracles cover locomotion and all six animation clips. Real
Jolt gameplay tests cover walking, immediate reversal, walls, jump/no air-jump,
free-mode cancellation, unchanged rebuild count, bad/stalled clocks and matching
60/120 Hz frame partitions. A real bouncy-pair negative control rebounds above
3 m/s without player designation; role1 suppresses bounce below 0.1 m/s and rests
within 2 mm, including after rebase. Actual C API UserData reads verify roles.

The standalone eight-scenario physics probe passed after slop/update checking,
before addition of the listener. The later feature-on suite exercises the new
listener; do not describe that older standalone run as a listener test.

The shared Vulkan Pro-frame GPU fixture passes after the integration: 149 actor
pixels, 149 silhouette changes, 1218 floor-shadow changes and 150 final-motion
pixels; identical Vulkan base repetition changes zero pixels. This static fixture
does not establish moving gameplay-prop rendering or DX12 repeatability.

Actual windowed Vulkan/RTX3060Ti Lab: opaque animated astronaut, shared mesh
shadows, props and reflections visible; Space produces bent-leg jump, height
1.67->2.10 m then returns to 1.67 m. C round-trip preserves pose and Jolt steps
continue (96991->98444->100788 in final observation). Menu exit succeeds. Observed
HUD roughly 87..92 FPS at 1280x800/pixel scale2/FOV120/exposure0.92 is not a paired
GPU timestamp benchmark or a general 100 FPS claim. Held-key UI walking was not
verified because timed key holds are unavailable in this Windows UI tool; real
solver tests exercise sustained movement. Final log has no reported GPU errors.

## Open Gates

Planet/orbit radial gravity, shell/terrain contacts, common scene/settings parity,
full restitution controls and global default-Jolt policy remain incomplete.
Reflection LOD, line-light multi-lobe shadows, DX12 base repeatability/default FXC,
water, geography, XR, rocket/native mission and performance remain full-goal work.
The player pose is finite-checked; prop-state publication needs equivalent
hardening. This checkpoint does not establish browser-quality native parity.

Two bounded Cursor jobs supplied inventory and pure controller reuse; one Codex
worker extracted toolchain/launcher helpers. Coordinator reviewed and integrated
the code and performed tests/runtime acceptance. No paid automatic retry.
