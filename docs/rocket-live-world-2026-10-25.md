# Rocket Live World Session And Plume

Continues rocket-pad-contacts-2026-10-25.md; full launch/native/public goal remains
open. Current world host is still primary-only, not ordinary mission/menu delivery.

## Source And Methods

- `engine/game/rocket-flight-session.mjs` owns injected runtime, strictly bounded
  controls, run/pause, monotonic wall clock, manual0..1s steps, inactive/stalled
  reasons and disposal. Resume starts a fresh clock; >250ms gaps explicitly pause,
  never silently clamp/catch up hidden time. Effect callbacks get actual120Hz
  physical elapsed, not requested wall delta. Callback/solver failure poisons
  publication. `deactivate()` handles DOM blur without mixing event and RAF clocks.
- `engine/game/rocket-flight-runtime.mjs` zero-time advance publishes throttle/
  direction without running a solver step or burning fuel. Session cutoff uses
  this so a paused engine cuts immediately; effect callback still skips zero dt.
- `env/browser/rocket-world.mjs` binds slider/Space thrust, arrow tilt, run/pause,
  cutoff and manual QA buttons. Steering checkbox explicitly gives arrows back
  to camera. Existing app key handlers skip rocket-owned keys instead of moving
  camera/actor simultaneously. Blur/hidden clears held controls and pauses.
  Host lifetime aborts all listeners and session owns runtime/contact teardown.
- `engine/effects/rocket-plume-state.mjs` consumes the same accepted propulsion
  and attitude; max192smoke+80flame for current5authored nozzles, smoke lifetime6s.
  Smoke birth requires atmospheric engine density, flame does not. Counts expose
  actual live state, not an estimate. Launch-site spherical smoke floor is an
  approximation, not arbitrary DEM collision or fluid dynamics.
- `engine/game/rocket-rigid-layer.mjs` captures particle state once per accepted
  frame and rebases f64 positions separately for each eye. No simulation in RHI
  or presenter. Stereo draw order is world/character/rigid/plume/finish.
- `shaders/webgpu/rocket-plume.mjs` emits a demand-selected metric-depth variant
  of the SAME small billboard shader. It samples actual shared Hit0 metric depth
  and discards occluded fragments; no full-screen compute/scene traversal.
- `rhi/rocket-plume-pass.mjs` metric mode uses explicit unfilterable-float texture
  binding (rgba32float does not require float32-filterable), premultiplied HDR
  color blend and preserves destination alpha/log-depth. Explicit multi-view mode
  allocates distinct slots per eye in the same encoder. Max512particles/16views.
  BeginFrame requires previous encoders submitted/discarded: queue-order buffer
  reuse, no per-frame GPU wait. Disposal still waits owner retirement.
- Primary RHI demand-creates plume only for the rocket world, draws after current
  rigid geometry into linear fxColor using shared metric depth, and disposes with
  renderer. Other scenes do not compile/use this pass. No fake second renderer.

## Evidence And Limits

Primary selected66testsPASS/0SKIP; clean component source39testsPASS/0SKIP,
including actual Naga selected explicitly (not skipped in the export).
Session11tests plus actual packagedWASM session test pass:2s live clock is exactly
equal to direct fixed-step flight, cutoff consumes0time and immediately publishes
zero engine thrust, no later fuel burn, smoke retires after7manual coastseconds.
Existing contact/orbit tests still pass. Default+metric plume shaders pass actual
Naga. Pass tests cover alpha preservation, explicit metric binding and stereo
slots; presenter and layer tests cover order, accepted snapshots and eye rebasing.

Existing Chrome tab on localHTTPS4202 original planet QA: at1s altitude370.74m,
speed13.88m/s/fuel198190.8kg/flame visible. At4s476.05m/56.59m/s/192763.3kg;
cutoff/coast5s527.71m/46.74m/s/same fuel/flameOFF, consoleerrors0. Actual image
inspected, not just assembly. Run advanced5.00->5.08s, then correctly showed
stalled pause under sparse browser cadence. This is NOT smooth foreground
keyboard/FPS acceptance. Cutoff-on-pause browser recheck passed: time remains1.00s,
altitude370.74m/fuel198190.8kg, flameOFF/smoke30 immediately; after7manual coast
seconds rocket returns to pad361.32m/.04m/s, same fuel, smoke0/errors0.
Final primarybuilda6c9357248/4ca60f0ade/fc33aee7e2 repeated1s thrust/pausedcutoff:
370.74m/13.88m/s/198190.8kg, flameOFF/smoke30/timeunchanged/errors0. No public
release: shared browser/RHI hooks remain primary-only pending clean port.

Billboards are approximate center-sorted transparency. They do not write their
own transparent lens depth/motion; optics uses dominant opaque geometry depth,
and atmospheric/multiple-scattering transport is not volumetric smoke. No plume
illumination feedback to ground. These are explicit limits, not full optical
parity. No actual stage/payload art or debris bodies, ordinary mission/menu,
native play, performance or public deployment acceptance. Next priority is a
deliberate clean world-host port, not another isolated renderer/physics fork.

Cursor session worker timed out181.992s with two draft files and no final report.
Coordinator reviewed/promoted after fixing monotonic tracking/strict active flag,
added deactivation and zero-time cutoff, and ran actual tests. Do not report
worker completion as PASS. Worker/supervisor19516/30548 confirmed absent.
