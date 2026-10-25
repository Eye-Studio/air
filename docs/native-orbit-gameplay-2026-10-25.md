# Native Orbit Gameplay

## Implementation

Ordinary native menu now exposes Lab, Orbit and Planet. Orbit uses the existing
WorldDry renderer, animated GamePlayer and fixed120Hz Jolt owner; it is not a
separate diagnostic frontend. `native/src/scene/orbit.rs` owns the ring instance.
`native/tools/export-orbit-contract.mjs` runs production `engine/ring.js` and the
render/physics dimension guard at build time. Altitude200000m, tube radius125m
(diameter250m), spawn arc and clearance come from that production contract.

`physics_wasm/src/orbital_shell.rs` contains the reused pure f64 closed hollow
torus mesh kernel, with inner/outer surfaces, welded caps and2mm chord budget.
Native `physics/ring_shell.rs` selects stable arc-cell patches around dynamic
bodies with swept-volume coverage. `physics/jolt.rs` creates actual MeshShape
contacts via the typed Jolt5 bridge in `player-settings.cpp`. Local vertices are
downcast only after subtracting the f64 anchor. Generated shell bodies remain
separate from authored collider roles; rebase preserves dynamic state.

Orbit spawn must not be projected onto Earth's surface. Gravity is radial,
inverse-square; support classification does not correct post-step positions.
LinearCast CCD covers dynamic spheres. Follow-camera placement is clamped to
the interior after rig placement; free camera can leave the tube intentionally.
Spawn operation ordering matches the browser, including rounding at1e12m.
An initially failing translated oracle caught the difference between algebraic
simplification and actual production arithmetic; tolerance was not increased.

## Evidence

- `pwsh -NoProfile -File native/tools/run-native.ps1 -TestOnly -LibClangPath
  <installed-libclang>`:63pass,8ignored. Real Jolt tests include floor rest/jump,
  30m/s ceiling/side contacts, multi-patch travel and rebase, plus >200m actual
  GamePlayer travel. Browser spawn oracle executes the real JS factory for
  translated worlds and several player radii.
- Feature-off native suite47pass,8ignored; `native/tools/run-jolt-probe.ps1`
  passed both adapter tests12/12 and real executable contact/rebase assertions.
- `cargo check --offline --manifest-path physics_wasm/Cargo.toml
  --target wasm32-unknown-unknown`:PASS. This is compilation, not browser solver
  execution. Native kernel suite28pass is recorded separately from GPU.
- BuildOnly succeeded with native-jolt. Actual Vulkan RTX3060Ti window
  PID26176/window42731574 opened Orbit from its ordinary menu. Actor visible,
  height199876.67m camera HUD, Jolt2441->4493steps, C switched to free and back,
  M returned to menu. No ERROR/panic/device-lost/failed lines in
  `.air-agents/native-orbit-stderr.log`. Prior PID11104 was intentionally closed
  for relink. No extra browser tab/server was started; HTTPS4173 preserved.

## Open Gates

The observed HUD21..27FPS is NOT performance acceptance. Distant ribs still
alias/noise, and the glass/planet image needs further inspection. A screenshot
does not prove precise visual contact at the feet; shell/spawn tests establish
numerical agreement, not a complete visual-quality claim. Sustained held-input
UI walking was not exercised; solver tests cover sustained movement instead.
The scene currently uses one static equatorial collision shell, not the full
three rotating nested rings. Browser still uses its JS shell adapter; exporting
this Rust kernel to WASM does not establish a single runtime implementation.
Native Rocket/water, DX12 Output, full settings/design and platform parity remain
open. Full goal remains active.

Cursor bounded physics worker `native-orbit-jolt-20261025-v1-9b6e6e59` completed
357.869s/exit0, three allowed files, no scope violations. Coordinator reused the
existing kernel, integrated scene/camera/contracts, reviewed and ran acceptance.
No paid retry. The immediately preceding Rocket reply only reran existing tests
and is classified no-progress toward the broad goal; this checkpoint changes
the actual native application and records remaining defects explicitly.
