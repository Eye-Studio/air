# Rocket Controls And Shared DEM Scene

## Controls

- `physics_wasm/src/rocket_controls_api.rs`: shared WASM/native throttle lever.
  W/S change demand at0.4/s, minimum5%, zero below the minimum. W from zero
  ignites at the minimum plus the frame increment. Axis cancellation holds;
  dt0 does not change demand; accepted wall-clock step0..0.25s.
  E toggles zero/remembered demand (minimum5% if none). No repeat toggling.
- `env/browser/rocket-world.mjs`, `native/src/main.rs`, `native/src/rocket.rs`,
  `native/src/input.rs`: W/S captured only with Rocket controls enabled, otherwise
  retained for camera; E is the motor toggle in Rocket. Motor stop does NOT
  pause coast. Settings/blur/stall safety remains separate. E clears held W/
  Space so the same held command cannot immediately undo the stop.
  Removed the separate confusing Russian cutoff button. One dynamic
  start/stop button shows E. Sliders also map subminimum demand to zero.
- `physics_wasm/src/launch_vehicle_api.rs`: debug refill restores the ORIGINAL
  authored fuel capacity by attached component ID, not remaining fuel. Candidate
  validated before commit, no integration/teleport/velocity or ignition reset.
  Separation partitions capacity ownership between parent and child; refilling
  a parent cannot resurrect detached fuel. Added mass is explicitly debug input,
  not conserved fuel transfer from a modeled tanker.
- Runtime/session publish owned refill snapshots; ordinary web/native buttons
  say refill to100% (test), and native now exposes remaining fuel. Web refreshes
  plume state at dt0 after refill. WASM and matching glue rebuilt.
- Stage separation is explicitly disabled with a model-partition explanation;
  there are currently NO stage keys/buttons. Backend separation capability is
  not delivered game-stage art or Soyuz payload gameplay. This gate stays OPEN.

## DEM Inputs

- `native/tools/earth-terrain-assets.mjs`: Node filesystem host for the ACTUAL
  browser asset loader/runtime-patch. Host ArrayBuffer/typed-array/WebCrypto
  constructors injected into VM, bounded responses, no network/traversal or
  symlink escape; manifest SHA verification remains in the common loader.
- `native/tools/export-earth-scene.mjs`: shared EngineBodies/Scene/Player,
  real permanent earth-spawn-z14 manifest/mesh, exact terrainPatch, common
  geometry2 and GPU lattice packet. Returns Earth schema1 with geometry,
  body-relative f64 render_origin, player_center, terrain and Rocket mission.
  Missing/corrupt assets FAIL instead of quietly returning sphere geometry.
- `native/src/scene/earth.rs` + Cargo exporter: strict schema/frame/terrain
  admission, uses real DEM mission and geometry. Original pure base-sphere
  authoring exporters remain reference fixtures; ordinary native Earth/Rocket
  no longer uses their incomplete world input. No hardcoded339m height patch.
- PlanetScene exposes common terrain/player/clearance ports; renderer uploads
  DEM independently of water; camera and Jolt consume that same packet and
  anchor. Lake retains its existing packet and shares the extracted triangle
  clearance helper in `scene/surface_packets.rs` rather than depending on Earth.
  Orbit/Lab do not acquire DEM work. Coordinates rebase before f32 upload.

## Executed Evidence

- Codex Raman: one allowed API file, eleven scoped tests passed, reviewed and
  closed. Coordinator owns controls, actual WASM rebuild and runtime evidence.
- Cursor89ea84af timed out360.931s with ONLY a filesystem-host draft, no completed
  exporter/tests/report. No paid retry. Coordinator reviewed/hardened draft and
  wrote remaining exporter/tests/native integration. Do NOT call this workerPASS.
- Rust53PASS; native125PASS23ignored, all-targets check and actual buildPASS.
  Full Node1500PASS15skip/1515total plus final affected10testsPASS after the
  zero-time plume-refill refresh. Real WASM ABI50/runtime11 assertionsPASS.
- Real shared asset hash/unchanged-source/same-seed tests and path/size/missing/
  corrupt-SHA rejection pass. Actual Rocket height363.8205928672105m; native
  now shows363.8m and camera406.63m, matching ordinary web363.82/406.6m.
- Actual native Jolt fixture on DEM (outside house obstacles): rest/jump/walk/
  rebase at origin AND translation[1e12,-1e12,1e12], jump0.4332/0.4333m,
  travel131.880m, two world rebuilds, terrain normal-distance gap<5mm. The actual
  game spawn stays authored inside the house; the old unobstructed travel test
  hit its wall after2.53m. Moving the TEST fixture is not moving the game spawn.
- Actual WASM/DOM/Jolt host tests hold W/S, exercise E/no-repeat, disabled stage
  UI, refill and preserved simulation time. Native owner tests verify restored
  throttle, active coast after stop, refill and unchanged kinematic snapshot.
- Existing ChromeQA1570324445: physical E changes0->5%/flameON, E backOFF;
  manual1s burn fuel198190.8kg, refill200000kg with same370.74m/13.88m/s/1.00s,
  E removes flame; errors[], image recorded, returned MENU. One live-clock check
  hit the pre-existing250ms safety pause during automation; not attributed to E
  and not concealed as a successful uninterrupted browser-clock test.
- Ordinary native14396, DX12 WINDOWED1280x800: real DEM visible, all groups
  ready, E5%/80flame particles and fuel burn; second E0/0flame while running
  time continued; button refilled195993.4->200000kg. No ERROR/panic/validation
  log, images recorded, returned MENU. A momentary Sky W press did not span a
  frame; native held-W/S acceptance is the executed controller/host tests, not
  falsely claimed from that instant UI input. HUD~120 is observational only.
- Existing HTTPS15260/dist preserved and updated; no new tab/server. Native30836
  closed only from observed MENU for relink. Final14396 remains OPEN MENU.

Evidence PNGs: `docs/evidence/rocket-controls-dem-2026-10-26/`.
Ignored logs: `.air-agents/earth-dem-*.log`, `rocket-inputs-*.log`,
`rocket-native-input-test.log`, `rocket-controls-rust-tests.log`.

```text
node --test tests/native-earth-terrain-export.test.mjs tests/rocket-throttle-refuel.test.mjs tests/rocket-mission-spec.test.mjs
cargo test --offline --manifest-path physics_wasm/Cargo.toml
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt
npm test
npm run build
```

## Remaining Gates

This is the existing real512m local DEM, NOT global native terrain/imagery LOD,
streaming nine browser tiles, polar/global coverage or seamless native tile-edge
transition. Native global/fallback continuity and distant imagery remain open;
the screenshots are not a claim that a full planet now has detailed relief.
No shader formula edits or new native Vulkan runtime capture this milestone;
shared data admission/contact checks do not prove all-angle GPU precision/FPS.
Stages/Soyuz, full native rendering parity, water/clouds/XR and whole-goal
performance remain open. Stable milestone is not completion of the full goal.

## Release And Follow-Up

Subsequent authoritative result: Actions40332793931 SUCCESS and public91e64074
HTTPS/bundles/exact RocketJS+WASM verified. Detailed evidence and corrected
initial-view diagnosis: docs/native-follow-obstruction-2026-10-26.md. BOTH hosts
have dark initial house interiors; the OBB port does not fix that appearance.
The paragraphs below describe the earlier observation, not the current CI state.

Runtime91e640746afd8a59a3a3419bed5865f9290ae166 promoted atomically/non-force to
main and release branch. Actions40332793931 is authoritatively IN_PROGRESS;
build-push121606298686 currently executes Build & push frontend. A bounded
observation ended while the SAME run remained live; no restart or diagnostic
Telegram request. Public deployment must not be claimed before verification.

Additional ordinary native Planet check: all shader groups ready, DEM and
astronaut/Jolt active, no log errors. Initial third-person image is blocked by
the authored house interior/wall (see native-planet-initial-view-open.png), so
Planet initial-camera/wall-occlusion acceptance stays OPEN. The game-authored
player starts at the house center (EngineScene PLAYER_SPAWN_EAST/NORTH also
define house center); native camera only clamps terrain, not house visibility.
Next inspect shared browser camera-obstruction policy and port the actual
clearance behavior, rather than moving the player or altering DEM height to
conceal it. Returned native14396 to MENU; both local/native menus remain open.
No unsupported claim that Planet looks correct or full parity is achieved.
