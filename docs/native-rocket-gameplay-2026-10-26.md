# Ordinary Native Rocket Scene

This supersedes the earlier offscreen-only/authoring-only Rocket limitations.
The Windows menu now launches an actual Rocket game session and source model,
not a reduced model viewer. This is still an experimental launch, NOT complete
browser/native or mission parity.

## Game And Controller

`native/src/rocket.rs::GameRocket` owns the common RocketFlight, real source-cloud
RocketPadContacts, accepted ABI1 snapshot,120Hz ticks and owned attitude. Shared
RocketAuthoring supplies physics/body/site/mesh pivot/step/camera defaults.
Kernel owns thrust/gravity/fuel/orbits; Jolt supplies only swept pad corrections.
All control channels are admitted before stepping; failed propagation poisons
the session. Inactivity/settings or a frame>250ms stops/publishes engine cutoff
without catch-up. Pause freezes simulation time; resume retains inertial state.
No alternative native orbit integrator or manual floor clamp was introduced.

`physics_wasm/src/rocket_controls.rs` is a pure shared Rust body-rate controller:
normalized axes, right-handed frame, diagonal input normalization, Rodrigues and
reorthonormalization. Coordinator corrected worker's zero-max-speed admission to
the actual JS interval(0,pi]. Native game uses it now. The browser STILL uses
its existing JS controller: exporting/wiring the Rust controller through WASM
remains an explicit single-source gate, not silently claimed achieved.
An executed256-command comparison against actual stepRocketControls matches
all axes/throttle/angular-speed within1e-12; shared controller7unit tests pass.

`main.rs` owns mission lifecycle, input routing and UI. No GamePlayer/astronaut
is allocated for Rocket (GamePlayer::new also explicitly returns None). Arrows
steer and Space starts full thrust by default; checkbox releases these to the
free camera. WASD remains free movement. Running/throttle/cutoff/status controls
are visible, with incomplete flame/smoke/staging labeled honestly.
`C` or the checkbox toggles follow; distance40..2000m. Follow uses accepted
vehicle position and requested camera basis, not velocity lag. Exit retains eye.
Camera.look_at derives radial heading in f64, including authored initial camera.
Menu cards now use bounded adaptive rows so the fifth card is not clipped.

## Render And Resources

GameSceneKind::Rocket reuses the shared Earth environment with a distinct kind
flag, authored camera/FOV and WorldDry profile. SceneActors::Rocket requests only
the actual rigid model/atlas, not character resources. Warmup returns a ready
NativeRigid and queues a timed `rocket` checklist row. Empty character BVH counts
are reset, preventing old scene data from surviving an actorless transition.

`gfx/native_rigid.rs` loads all9040source triangles through strict RigidMeshAsset
and the reviewed atlas path/flip/pivot, generates a full SRGB mip chain with the
exact shared mip WGSL, and uses linear mip filtering/8x anisotropy. MipmapPass now
admits only explicit Rgba8Unorm or Rgba8UnormSrgb formats; old default unchanged.
Projection helper preserves the old character5000m far plane; rigid projection
uses1e7m like browser. Model translation subtracts f64 eye/body coordinates and
pivot before f32 conversion. Model/VP history commits only after accepted queue
submission, immediately before presentation, matching existing character history.
Sun visibility includes planetary eclipse; material remains opaque.

`ProFrameGraph::encode_scene_profiled` adds a generic rigid composition slot,
preserving old encode/character/profiling wrappers. It captures immutable416B
view data and a distinct metric hit texture before encoding, copies primary hits
after atmosphere, draws shared rigid WGSL into FX/hit/material MRTs, then runs
existing output/DOF. Owned Depth32 and hit-copy targets avoid read/write aliasing.
Late-raster flags80 preserve the existing atmospheric/optical/motion contract.
There are NO newly implemented Rocket ray reflections/shadows, flame/smoke or
stage/payload geometry in this milestone; those remain required work.

## Executed Acceptance

Native111PASS/22ignored (`rocket-game-full-tests.log`); all-target check PASS
(`rocket-game-check-final.log`); no-default-feature binary check PASS
(`rocket-game-nojolt-check.log`). Shared controller7PASS; full JS1503total,
1488PASS/15skip/0fail (`rocket-game-node-final.log`). Native BuildOnly final
passes (`rocket-game-build-ui-final.log`). These checks do not replace the
ordinary runtime observations below.

Actual ordinary DX12 app6504, windowed1280x800: menu Rocket -> source model,
atlas/mips, all base/reflection rows ready, no character row. UI follow enabled,
throttle0.98/run: flight reaches99.0s/110855.4m/3218.1m/s; model stays centered.
Pause confirmed, then M returns to menu before closing for next build.
`docs/evidence/native-rocket-gameplay-2026-10-26/rocket-follow-dx12.png`.
HUD~120FPS is an observed reading, NOT GPU-timestamp/full-platform benchmark.

Actual Vulkan app20980: same source model/atlas/environment; all base/reflection
rows ready, C toggles follow ON/OFF and preserves free eye on exit. Actual image:
`rocket-vulkan.png` in the same evidence directory. No GPU validation errors;
existing Vulkan unknown-present-mode warnings remain. Returned to menu, closed
only from menu, relinked UI fix. Final app13324 remains OPEN in windowed Vulkan
MENU, adaptive rows verified in `menu-vulkan.png`. Other app instances closed;
public/browser menus, local HTTPS15260 and dist were not replaced or reloaded.

## Important Open Work

Ordinary DX12 uses slow FXC in this run: directPrepare29.97s,
glassSolarLighting47.27s, specularSolarLighting45.26s. Vulkan corresponding
rows63.6/103.4/101.4ms; explicit DXC gates from prior work were also faster.
This is a concrete compiler-selection bottleneck to fix next, NOT evidence that
all shader startup is now fast. No driver compilation was interrupted/restarted.
Texture decode6.3s/rigid load1.75s also remain measurable startup costs.

Next: ordinary DX12 compiler policy, Rust controller WASM consumption, actual
shared flame/smoke rendering and authored stage/payload separation. Rocket
shadow/reflection/XR/public release and full engine/world/water goals remain
active. No native binary distribution or website deployment is claimed.

Cursor59350652 completed117.407s with2allowed control files/exit0/no violations,
7isolated tests; coordinator reviewed/corrected admission, integrated game/RHI,
ran independent JS comparison and actual two-backend window acceptance. No
paid retry or extra worker spawned. Canonical skills carry this handoff.
