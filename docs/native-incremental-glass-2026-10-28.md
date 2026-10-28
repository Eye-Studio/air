# Independent native Glass publication

## Implementation

`native/src/gfx/pro_frame.rs` separates Glass and Specular pipeline ownership,
optional kinds and target allocation. The ordinary serialized scheduler in
`renderer.rs` now publishes Glass first, invalidates old targets and resets
post/history state at the existing renderer-owned admission boundary. Specular
is a later job, not a prerequisite for presenting dielectric Glass.

The Glass-only path is Direct -> Glass -> Atmosphere -> Output. Atmosphere
binding9 reads Glass when available; otherwise it reads Direct. Once Specular
is ready, its original inputs remain binding4=Direct and binding8=Glass (Direct
fallback for non-world profiles). Glossy/Indirect still depend on Specular.
The timestamp boundary after Glass is present even when Specular is absent.
No shared WGSL, shader ABI, optical equations or browser graph changed.

The actual next-optional policy is extracted as `next_optional_kind` and tested
for world/non-world demand, dependent stages, disabled reflections, failure
latching and unrelated DOF. A Specular failure does not remove installed Glass.
The worker remains single-result-per-job; no parallel compiler queue was added.

Optional results retain an Arc to the exact graph owner as well as the existing
WarmupRequest. Admission requires both to match before handling either success
or failure. This prevents an old same-profile graph's result from attaching to
or latching an error on a replacement graph. Compatible reuse of the same
graph remains intentional. Target owner and revision validation is unchanged.

## Evidence And Scope

- `cargo check --offline --manifest-path native/Cargo.toml --all-targets`
  passed again including the new GPU fixture and owner predicate. The earlier
  broader check exposed and
  fixed missing global-relief module imports in three standalone probes;
  those repairs are checkpointc60c9245, not a shader change.
- Four production scheduler/progress policy tests and the exact owner/request
  predicate test passed in the canonical full native-jolt suite:141passed,
  26explicitly ignored,18.78s test time. Retained raw evidence:
  `evidence/native-incremental-glass-2026-10-28/jolt-suite.txt`.
- Actual DX12 `native_pro_frame_gpu` passed: Lab core/specular91/117 changed
  pixels; foreign owner/stale revision rejection;149actor pixels,
  1218full-BVH shadow changes and150motion-bearing focus pixels. This guards
  the non-Glass path, not WorldDry Glass appearance or startup improvement.
- Independent read-only Codex review found no concrete scoped defect in
  order, binding, timestamp, demand or owner admission. Its missing-coverage
  notes remain important: no live renderer late-result race test, WorldWater
  Glass-only image, incremental Specular image, or timestamp readback gate.
- `native_glass_only_frame_gpu` exercises production WorldDry graph with Glass
  attached and Specular absent, stale-target rejection and red/blue injected
  Glass -> Atmosphere binding controls. It is an explicitly limited1x1 wiring
  witness, not a physical transmission image or FPS test. DX12 execution
  PASSED559.82s, session77310 TERMINAL exit0. This long duration is not a
  startup optimization. Retained raw evidence:
  `evidence/native-incremental-glass-2026-10-28/world-dx12.txt`.

Raw logs are `.air-agents/incremental-glass-{check,tests,lab-gpu,world-gpu}`
with `.out`/`.err` suffixes. Old binary16500 exited normally from menu after
these checks (unlike the first featureless run); this is not a shutdown fix.
Canonical native-jolt candidate BuildOnly then passed9.17s. New sole process
2192 launched for ordinary validation; revalidate window/compile state before
input. Browser/private game-design/parked sky work untouched.

## Open Gates

Ordinary DX12/Jolt Orbit incremental-presentation gate now EXECUTED: Glass
published14:28:03Z, Specular published14:29:11Z. An actual foreground frame
between those events shows the astronaut, transparent tube, stars and Earth
with specularSolarLighting still compiling. The later frame retains the scene
after Specular publication. Both raw screenshots and event/profile logs are in
`evidence/native-incremental-glass-2026-10-28/`. This removes approximately68s
of unnecessary waiting for Glass in THIS launch; it does not shorten shaders.

No logged ERROR was captured. Full-ready revision2 profile windows show
Glass~22.05ms, Specular~1.70ms at640x400; HUD~39FPS. The earlier~19ms baseline
was not a controlled clock-identical A/B, so this is neither an FPS improvement
nor an established regression. Expensive Glass transport and compilation remain
open. WorldWater incremental image, live stale-result race, Metal and full goal
acceptance also remain open. Sole current app2192/window77071354 is full-ready;
do not restart or repeat the accepted Orbit gate merely to regenerate evidence.
