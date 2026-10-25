# Indexed Glass Composition

## Method And Invariants

`shaders/webgpu/ray-glass-transport-builder.js` derives stored composition helpers
mechanically from the existing `continuationComposeLeg`/`continuationCompose`
bodies. The production compose entry passes a record index, not the complete
3024-byte continuation tree by value. Read immutable storage members at their
point of use. The reference helpers remain available to numerical fixtures;
production module pruning selects only the reachable stored path.

No shader ABI, scratch stride, weighting, arithmetic order, Fresnel, atmosphere
formula/sample count, reflection/transmission/film leg or water branch changed.
The marker/bounds guard still precedes storage reads. This is a storage/local
aggregate optimization, not reduced-quality optics. It is shared by native and
browser assembly; cross-backend performance benefits are measured separately.

## Attribution And Measured Native A/B/A

`AIR_FRAME_PROFILE=1 AIR_FRAME_PROFILE_GLASS=1` enables optional inside-pass
timestamp pairs around each Glass stage dispatch, preserving tile-major order,
pass boundaries, scratch reuse and workgroup counts. Five per-stage durations
are summed over all tiles for each frame, then120-frame medians are reported.
512 bounded query slots; if the full tile set cannot fit, omit the entire
detailed sample, not a truncated total. Group-level profiling remains available.
Unsupported inside-pass features do not become ordinary device requirements.

Ordinary Vulkan RTX3060Ti window1280x800/internal640x400, same default Orbit
camera/settings and installed reflections. Logs in `.air-agents/`:

| Run | Prepare | Expand | Local | Solar | Compose | Glass group |
| --- | --- | --- | --- | --- | --- | --- |
| A native-glass-detail-stderr.log | 2.269 | 8.418 | 2.500 | 3.651 | 27.335 | 44.731 |
| B native-glass-stored-stderr.log | 2.215 | 9.376 | 2.500 | 2.982 | 1.870 | 19.838 |
| A2 native-glass-control-stderr.log | 2.239 | 8.529 | 2.432 | 3.147 | 28.119 | approximately45 |

A2 temporarily restored only the production by-value call, rebuilt/relaunched,
and recovered the high cost. Stored call restored before final build. HUD22->44
FPS in this local sequence is observation, not a universal100FPS result. Live
time, GPU clocks and other shader work are not frozen; numeric output evidence
below is separate from timing. No shader quality toggle was used for this win.

## Numerical And Runtime Evidence

- `tools/glass-compose-storage-fixture.mjs` extracts actual old/new helpers and
  structs.256 GPU-generated records cover1..3legs, water modes/1..2rays/exiting,
  weights, atmosphere49.5/99/148.5 path lengths, skip/reflect/gravity flags,
  glow and NaN-poisoned unused leaves. Vulkan actual `gl-native` ignored test
  `glass_stored_composition_matches_reference`:1024channels bit-exact/finite;
  all256 omitted-first-leg negative controls differ. External atmosphere/water
  functions are deterministic stubs to witness argument/branch agreement, not
  full physical transport verification or DX12 execution.
- Native build validates actual full WGSL; ordinary Orbit image retains actor,
  ribs, glass and atmospheric limb. Existing noisy distant ribs remain visible.
  Final B2 PID20248/window44894412 repeated compose1.866ms/Glass19.582ms,
  HUD46FPS; M returned to menu. Native suite66pass9ignored (numeric GPU test
  above executed separately). No ERROR/panic/map-failure in final runtime log.
- JS1361tests:1348pass13skip. One preexisting radiometry source regex initially
  rejected rustfmt whitespace; it now accepts whitespace/trailing comma without
  changing required negative-emission arguments. No radiometry code changed.
- Web existing local QA tab1570324445 loaded the candidate, finished Glass and
  Specular/Atmosphere pipelines and showed night-side stars/ribs/actor, errors[].
  Existing FBX warnings remain. Initial white frame before Atmosphere readiness
  resolved, but startup remains slow (Glass solar16.68s) and observed web HUD7FPS
  is NOT performance acceptance. QA returned to menu; user's public Rocket tab
  untouched. No new browser tab/server was started.

## Remaining Work

Glass Expand8..9ms and local/solar5..6ms remain expensive; CPU character~6ms,
full web/backend parity, cold compilation, rib filtering, water/rocket/XR and
other full-goal gates remain open. Next investigate Expand aggregate access
and redundant miss resolution with numeric guards, not another optical shortcut.
Cursor review27e2d1a1 completed134.147s/exit0/no changes or violations; report
suggested repeated resolve/atmosphere sites but did not execute GPU checks.

## Publication

Public HTTPS build-info confirms clean `f22d9b089723a189d3f5a5fa5ec1379e815c7e04`,
built2026-10-25T19:52:14.681Z. `node tools/verify-web-release.mjs
https://airengine.tech/ f22d9b089723a189d3f5a5fa5ec1379e815c7e04` PASS checks landing/
game references, actual hashed bundles and declared UI assets. This supersedes
the earlier unconfirmed-deployment status; it is not public GPU/FPS acceptance.
