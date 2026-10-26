# Native Path Controls

## Implementation

`native/src/settings.rs` now has a typed RenderSolver::Ray/Path selection,
default Ray in both ordinary and Lab settings. `FrameState::apply_solver_settings`
converts it to existing shader mode0/1; the ordinary renderer calls it AFTER
scene presets, which would otherwise reset Lab to Ray. Settings equality already
resets camera/temporal history on changes. No shader mathematics or default GI
policy changed.

Native settings expose selected Ray/Path buttons at the top. Path explicitly
warns of four secondary rays, opaque surfaces<80m, no linear lamps, background
preparation and FPS cost. Existing demand/scheduler/checklist handle the actual
Indirect pipeline. Ray bypasses dispatch even if that pipeline remains resident;
returning to Path reuses the compiled pipeline for the same graph. This is an
in-process lifecycle, NOT persistent shader cache across process restarts.

Opt-in frame-profile labels now include solver, preventing120sample windows
from mixing Ray and Path. Pipeline revision already separates readiness changes.

## Executed Checks

- Native134PASS/24ignored, all-targets check and ordinary build PASS. New test
  covers Ray default, Path/Ray/Path across both scene presets and optional
  indirect demand with0/1/2 line lights. Shader assembly is not the runtime gate.
- Actual RTX3060Ti DX12 windowed1280x800/output,640x400 rendering, FOV120,
  exposure1, reflections ON, atmosphere ON, AA/temporal/DOF OFF, Planet house
  spawn. Main scene optional groups ready before switching mode through UI.
- Path was initially absent. Selecting it queued `indirect`, which compiled in
  7815ms, reached ready and changed the rendered image. UI remained responsive
  during background compilation. Console log contains no ERROR/panic/validation
  failure. This is actual DX12 execution, not only Naga/HLSL validation.
- Actual async GPU120frame windows recorded indirect group0ms Ray-before,
  approximately6.37..6.44ms Path,0ms Ray-after. Representative complete stage
  vectors (trace/direct/glass/specular/glossy/indirect/atmosphere/character/output/post/ui):

```text
Ray before: .277504,1.531904,.677888,1.809408,0,0,.576512,.140288,.083968,.090112,.015360
Path:       .280576,1.597440,.688128,1.731584,0,6.439424,.586752,.146432,.084992,.106496,.017408
Ray after:  .278528,1.603584,.685056,1.730560,0,0,.583680,.140288,.083968,.090112,.015360
```

These are live stage medians, not a deterministic scene-wide speed benchmark:
Jolt spheres/idle animation continue and settings UI was sometimes visible.
No M4, Vulkan, VR or100FPS acceptance follows from these numbers.

- Second Path activation immediately reused ready output; log has exactly ONE
  `compiling indirect profile=` occurrence. Restored Ray, closed settings,
  returned native31248 to MENU and left it OPEN. Earlier14452 closed only from
  observed MENU for relink. HTTPS15260/QA1570324445 MENU/public tab untouched.
- Evidence PNGs: `docs/evidence/native-path-settings-2026-10-26/`, including
  selected/compiling, Path-active noise, reverse Ray and reuse-ready states.
  Ignored logs `.air-agents/native-solver-{settings-tests,settings-all-targets,settings-build,app.err,app.out}.log`.

```text
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt
cargo check --offline --manifest-path native/Cargo.toml --all-targets --features native-jolt
# AIR_FRAME_PROFILE=1, WGPU_BACKEND=dx12 for the ordinary profiling run.
```

## Not Accepted As Finished GI

Path produces severe unfiltered Monte Carlo noise in this room; it is visibly
NOT production-quality GI. Its6.4ms cost and7.8s compilation are substantial,
not the desired lightweight/subsecond result. The late raster astronaut does
not receive this ray-primary indirect contribution. World-scale/general
multi-bounce GI, efficient reuse/filtering and cross-platform quality remain
OPEN. Do not hide those failures with constant ambient or enable this mode by
default. No new paid worker was needed for this small host-wiring change.

Native-only milestone: no web deployment needed, public runtime remains the
previously verified91e64074. All full-goal requirements remain active.
