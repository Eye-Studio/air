---
name: air-physics
description: "Implement or validate Air Jolt WASM/native physics, restitution contacts, large-world rebasing, solver lifecycle and orbital-shell collision. Use for actual solver parity, not renderer shadows."
---

# Air Physics

Forest contact qualification: docs/forest-contacts-settings-2026-11-08.md.
Real installed Jolt1.1.0,624statictrunks+ground, selected120step walk/trunk,
1e9worldtranslation and220mout/returnrebases pass. Actual EnginePlayer proxy is
a.36m sphere/GROUND_OFFSET=.36, not skeletal/capsule.20/24m interest is test
input, not a measured live scene/FPS policy. Preserve that qualification scope.

Android Jolt build: docs/android-host-main-2026-11-06.md. Vendored joltc-sys0.3.1
Jolt5.0.0 source/build-only patch: Cargo TARGET OS/env, Android NDK ABI/API/PIC/
c++_shared, x86 optional ISA off with matching bridge SSE macros. native/build.rs
uses vendored headers only; preserve ABI/features and desktop ISA policy. Source
comparison permits CRLF->LF text only; no solver content delta. Compilation is
not physical-device solver/runtime/performance acceptance. Do not import the
later research Windows static-CRT patch as part of this Android change.

Scene disposal: docs/physics-scene-disposal-2026-10-29.md. Facade dispose
retires active + pending generation once, clears body/WASM references, rejects
closed steps and gates every late import/factory publication. Browser close
barrier owns retirement; late terrain streams dispose without publication.
21focused + real Jolt world/replacement gates pass, not GPU/FPS/native parity.
Reentrant input/RAF/document host and pipeline reuse remain separate work.

Late first point activation: docs/planet-live-relief-migration-2026-10-27.md.
Facade prepareWorldGeneration stages separate owned-copy Jolt world/dt0,
one transaction, retains old until host/GPU acceptance. Shared f64 clearance
migration includes poses/prev poses/static anchors, unchanged velocity. Reject
stale rollback BEFORE touching host poses. Actual ETOPO404->GLO30 restored,
GPU-rejection rollback and360contact steps at1e12 PASS; ~300ms one-time staging,
ordinary/native/public/memory/FPS and airborne/stacking policy remain OPEN.

GLO-30 ordinary actor activation: docs/planet-point-demand-2026-10-27.md.
Load first point field BEFORE authored placement/Jolt, then use existing atomic
generation switches. Never replace active detailed support with a coarse parent
on IO failure. Real3point-region/360contact steps at1e12 pass, maxgap8.84mm;
render/collider radial difference6.17mm. Far-camera detail/native still open.

Fine planetary generation switch: docs/planet-relief-publication-2026-10-27.md.
Stage new source, actor-covering mesh, replacement regional sampler and GPU
buffer; pre-step publish must defer pending rebase and recheck LIVE actors.
Jolt and GPU rollback retain old generations until host publication succeeds.
Real3source switches/120contact steps each at1e12 pass within8mm; far-camera
multi-window/native/production-detail acceptance remains OPEN.

Planetary physical residency: docs/global-terrain-publication-2026-10-26.md.
physicsInterest carries sorted source sphere/object indices; player retained,
dormant poses/velocities frozen, sparse Jolt slots preserve contact identity.
Fingerprint membership; filter terrain coverage AND boundary guards with the
same selection. Global mode uses actual20Jolt swaps/6km/1e12 +90contact steps
per swap within8mm. Existing shared transaction owns rollback/rebase deferral;
do not compact arrays or silently remove support for still-active props.

Rocket debug refill/lever/E: docs/rocket-controls-dem-2026-10-26.md. Capacities
belong to original attached IDs and split on jettison; validate refill candidate,
never reset kinematics/time. Shared throttle lever minimum5%,40%/s, E remembers
demand; motor cutoff is not session pause. Actual native Jolt now consumes same
DEM as renderer; unobstructed test spawn differs from authored in-house spawn.
53Rust/125nativePASS, real1e12m DEM contact/rebase/jump gates; global tiles open.

Shared Rocket effects state: docs/rocket-shared-plume-2026-10-26.md. Rust bounded
f64 plume state + owned WASM adapter now feed ordinary web AND native. Air controls
smoke birth, NOT vacuum flame. GameRocket updates after accepted Flight/Jolt ticks;
zero-time refresh kills flame on cutoff. No new combustion/fluid solver claim.
47Rust/124nativePASS; actual100frame JS reference/WASM parity and GPU gates.

Browser Rust attitude consumption: docs/rocket-shared-attitude-wasm-2026-10-26.md.
Strict stateless basis9/controls3/output11 bridge delegates rocket_controls.rs;
ordinary browser host MUST inject createRocketControlStep(step_rocket_attitude).
No JS fallback for missing bindings. Fixed tolerance1e-5; own/freeze output before
physics mutation. Rust41PASS, real WASM1024command parity1e-12, Node1493PASS15skip.
JS reference remains fixture default/oracle only. No fresh GPU/FPS acceptance.

Ordinary native Rocket owner: docs/native-rocket-gameplay-2026-10-26.md.
GameRocket uses common Flight + real source Pad at120Hz, strict accepted snapshots,
pause/inactive/stall cutoff and shared Rust attitude.256actual JS commands match
1e-12; Rust controls7PASS, native111PASS/22ignored. Browser still uses JS controls:
WASM export/consumption is pending, not completed single-source control parity.

Native Rocket contacts: docs/native-rocket-pad-contacts-2026-10-26.md. Actual
typed Jolt5 source-hull/finite-pad owner, mass updates/CCD/translation DOFs and
f64 pad adapter now run against seven real WASM reference cases. Shared native
flight settles/lifts and bypasses orbit without f32 roundtrip.106nativePASS;
ordinary Rocket game/menu/session/render integration still absent, not delivered.
Joint game/physics tests belong in application root, not scene/physics probes.

Rocket mission data: docs/rocket-shared-authoring-2026-10-26.md. Actual shared
game builder now supplies web owners and native strict RustFlight construction.
rocketContactCloud REQUIRES authored pivot; physical pad and bypass share extent.
Do not duplicate mass/step/propulsion defaults in native. Real native Rocket pad
owner is now supplied by rocket-contacts.cpp/rocket_contacts.rs/rocket_pad.rs;
typed Jolt extensions must retain the pinned headers/ABI compiler flags.
Cursorb40f5415 timed out/no edits; never treat its task request as implementation.

Lab authored physics: docs/native-lab-authoring-2026-10-26.md. Lab now shares
the Planet/Lake descriptor path, exact authored actor center and parallel
mass/friction/restitution arrays. Reject role/count mismatch before zip/Jolt.
Player80kg/no-bounce remains unchanged; dormant source slots are retained,
not an implicit activation policy.93nativePASS plus actual DX12 Jolt running.

Native Planet/Lake authored props: docs/native-authored-prop-physics-2026-10-26.md.
Actual factory mass/friction/restitution now exported in parallel schema2 data,
strict admission and GamePlayer Jolt mapping (not render structs).91nativePASS,
actual high-rest vs zero-rest bounce; player no-bounce unchanged. Lab legacy
mapping is superseded by the shared-authoring milestone above.
Friction is a nonnegative coefficient, not probability; >1 is valid. Jolt5 default
rest combine is max, so ground rest0 does not suppress a bouncy prop.

Native Lake terrain: docs/native-lake-gameplay-2026-10-26.md. Pure heightfield
descriptor, actual ROLE_GROUND triangle mesh from rendered packet lattice,
f64 rebase, coverage-based tangent-ground suppression, classification-only
support. Accept packed f32 axes at1e-6; do not independently renormalize geometry.

Native ETOPO contact mesh (CPU checkpoint, no gameplay wiring): `physics/etopo_contact.rs`
builds the same east/up/south lattice as GPU/Jolt from embedded overview or fine
`FineReliefWindow` samples; `pack_contact_patch` + `surface_packets::jolt_heightfield`
reuse terrain admission and f64 render-origin conversion. Tests:
`etopo_contact_vertices_match_radial_height_at_poles_and_dateline`,
`packed_etopo_contact_round_trip_matches_jolt_lattice`,
`embedded_etopo_contact_rest_matches_radial_relief_near_equator` (Jolt gap <0.01 m,
radial residual <0.05 m). Authored Planet/Forest/Lake regression stays in
`jolt_heightfield_matches_gpu_ground_clearance_on_authored_packets`. Desktop
`--earth-site` only: `EtopoContactStream` (`native/src/scene/earth.rs`) prepares
the next overlapping 32×32 m patch on `air-etopo-contact` (depth-1 queue), drops
stale generations on menu/scene change, retains the published patch on
prepare/validation/Jolt/GPU errors, and publishes one transaction that validates
`SceneBuffers::validate_terrain_packet`, `jolt_heightfield` and live support before
`JoltWorld::replace_terrain_in_place` plus `GpuRenderer::publish_earth_site_contact_patch`
(no global fine-shader bind). Tests: `replace_terrain_in_place_preserves_dynamic_velocity`,
`overlap_prepare_keeps_published_center_until_handoff`,
`etopo_contact_stream_two_overlap_handoff_preserves_body_state`; opt-in walk log
`AIR_NATIVE_ETOPO_CONTACT_WALK_QA=1`. Open: live coordinator walk crossing fine
ETOPO60 tiles, XR/Android paths, runtime cargo/GPU acceptance.

Native ordinary Orbit: docs/native-orbit-gameplay-2026-10-25.md. Shared Rust f64
hollow-shell mesh, stable swept patches, typed Jolt5 MeshShape/LinearCast CCD;
no Earth-surface snap or post-step contact correction. Real rest/jump/high-speed/
rebase tests pass. Browser JS shell owner and nested rotating-ring parity remain
separate gates; WASM compilation alone does not switch the browser adapter.

Native Planet radial owner: docs/native-radial-player-2026-10-25.md. Real AddForce
in the common step path, zero GravityFactor, generated role3 contact tracked
separately from authored boxes.100m refresh bounds Earth tangent error near player;
no manual post-step snap. Terrain/ring/polar heading and complete parity stay open.

Release-tree Lab player: docs/native-jolt-player-2026-10-25.md. Ordinary launcher
explicitly enables real Jolt; Cargo defaults remain off. Fixed120Hz owner, authored
roles and typed player Added/Persisted no-bounce listener; no post-step pose fix.
Radial scenes/full restitution multipliers are not yet integrated in this tree.
Recheck actual paths: older primary integration references below are dated.

Rocket session: docs/rocket-live-world-2026-10-25.md. Strict monotonic clock,
explicit inactive/stall pause and actual fixed-step effect time. Zero-time
controls publish paused engine cutoff without burning fuel or moving the body.

Rocket pad contacts: docs/rocket-pad-contacts-2026-10-25.md. Native/WASM shared
contact displacement/impulse after propagation; Jolt zero gravity and authored
origin/COM velocity conversion. Actual imported-mesh support/lift/tilt and bitwise
orbital bypass pass. Finite pad/controlled attitude are not global DEM/free tumble.
Rocket fixed-step runtime: docs/rocket-flight-lab-2026-10-25.md. JS only schedules
owned Rust/WASM bodies at120Hz with bounded catch-up and retained remainder.
Poison publication after mixed-time solver failure. Actual lift/fuel/coast/cutoff
checked; Jolt launch contacts and normal scene/native acceptance remain open.

Rocket flight: docs/rocket-launch-contract.md and physics_wasm/src/launch_vehicle.rs.
Parallel propulsion, stable IDs, bounded f64 orbit integration and conservative
separation. Atmosphere crossing is not orbit; vacuum flame is possible.
Kernel tests/compilation do not establish scene/model/contact/control acceptance.

Paths are repository-relative. See `skills/feature-map.md` for related systems.
Browser adapter: `engine/physics/jolt-body.js`; native:
`native/src/physics/{mod.rs,gameplay.rs,jolt.rs,jolt-settings.cpp,jolt-settings.h}`.
Scene roles originate in browser factories and `native/tools/export-scenes.mjs`.
Read `docs/native-jolt-integration.md` and `docs/restitution-contact-gates.md`
for setup and evidence; recheck source before treating dated results as current.

## Solver Ownership

- Selected Jolt is not execution. Require a ready world, successful finite
  positive-dt steps and observable failures. Native diagnostics use
  `successful_jolt_steps`; unavailable/feature-off must not fake completion.
- CPU positions are f64/JS doubles. Subtract the anchor before f32 Jolt input.
  Rebase must preserve velocity, identity and contact behavior.
- Native pins joltc-sys 0.3.1/Jolt 5.0.0; browser uses jolt-physics WASM. The
  typed C++ bridge needs matching headers/flags, not guessed struct offsets.
  Detach the owned listener before freeing it or the physics system. Partial
  initialization must release every resource exactly once.
- As of 2026-10-02 native owns orbital shell contacts; browser production ring
  still reports `post-step-js`/`not-in-jolt`. Isolated candidates are not parity.
- Browser facade now selects ring collision ownership from the current step's
  `shellOwned` result. Manual correction must not run when Jolt owns it. Do not
  monkey-patch `EngineRing.collideSphereWithRing` globally or put persistent
  ownership flags on scene objects: backend transitions must remain explicit.
  `tests/ring-physics-ownership.test.mjs` covers dispatch/error propagation;
  it does not prove that a real shell has been integrated.

## Restitution Contract

UserData roles agree in JS/Rust/C++: player=1, dynamic=2, ground=3,
static-wall=4, ring=5. Author roles, never infer floor from dimensions or names.
Lab ceiling is static-wall; planet tangent is ground. CPU exported roles are
parallel to boxes, leaving the GPU box ABI unchanged.

Apply live multipliers in Added AND Persisted, without rewriting authored
body restitution, rebuilding worlds or resetting velocities:

- Player involved: zero.
- Dynamic/dynamic: `object * 0.5 * (a + b)`, not maximum.
- Supporting Ground/Ring: `dynamicRestitution * object * floor`.
- Other static or unsupported Ground/Ring: `object * a * b`.

Jolt normal moves body2 out. Negate when dynamic is body1 before testing
`normal dot localUp > 0.35`. Ground AND Ring need this gate; ceilings and
undersides must not become floors. Up is lab +Y or planet radial. Audit whether
player-derived up is sufficient for distant bodies before claiming world-wide
accuracy. Browser callback errors are retained and thrown after Step, not
through WASM.

## Verification

`node --test tests/jolt-restitution.test.mjs` executes actual WASM.
`native/tools/run-jolt-probe.ps1` checks feature-on/off and runs real
physics/gameplay/Earth/orbit probes. Use an idle `-CargoTargetDir` to avoid
replacing the live release; inspect source paths when reusing worktree caches.
Change settings during an existing contact: prove Persisted coefficient AND
physical response, unchanged rebuild count, and authored restitution.
Last-contact snapshots are last-writer-wins; isolate pairs from unrelated
contacts. Never accept `coefficient matches OR any contact exists`.
Verify initial inside/outside before penetration checks. Production tube
diameter is 250 m; synthetic 50 m probes do not prove production acceptance.
The production native probe now checks 250 m floor rest and ceiling/side hits
at 30 m/s. Segment counts derive from the 2 mm sagitta budget without a 512 cap
(125 m radius requires 556). Use `2*asin(sqrt(error/(2*radius)))` to avoid
`acos(1-error/radius)` cancellation. Do not relax tessellation precision after
changing dimensions.
Default Jolt CCD threshold .75 can miss a substep that moves a small sphere
deep into a thin wall. Current native typed settings/readback use threshold .05
and max penetration .001, both fractions of inner radius, NOT meters. Verify
large sphere radii separately: a fractional CCD tolerance is not a universal
millimeter budget. Record collider construction separately from steady step cost.
Cover floor/underside/wall/ceiling, body ordering, high speed, seams, translated
worlds, variable dt, cleanup and feature-off identity.

## Native ETOPO contact stream (desktop `--earth-site`)

`EtopoContactStream` (`native/src/scene/earth.rs`) streams **local** 32-by-32-cell Jolt/GPU
patches while overview relief stays on `world-dry-relief`. Pack `pack_contact_patch`
against stable `PlanetScene.render_origin`; track `EarthTerrain.contact_center`
separately. Publication order: CPU `validate_contact_publication` (clearance sample
is `player_world - render_origin`, not geocentric) → `SceneBuffers::stage_terrain` →
`JoltWorld::replace_terrain_in_place` → live GPU swap via `replace_contact_terrain_after`.
No post-replacement Jolt rebase. Ack `contact_center`/`fine_key` only after success;
`restore_unpublished` caps at three attempts. Disabled terrain header (zero origins)
must remain uploadable for Orbit/Lab (`upload_terrain` via `terrain_origins`, not
`validate_terrain_packet`). On Windows Vulkan/RTX 3060 Ti,
`AIR_NATIVE_ETOPO_CONTACT_WALK_QA=1 gl-native --earth-site=47.4998,9.5`
accepted two live handoffs with ETOPO60 loaded; the second reported a
-0.0009 m support gap. This does not verify mobile devices or global fine rendering.
