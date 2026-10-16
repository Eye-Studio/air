# Native Foreground Frame Timing

## Observation

Used Computer Use `@oai/sky` to launch the existing native executable, without
closing or navigating the existing Chrome GROUND tab. Native menu/Orbit entered
normally. First22-pipeline compilation remained responsive; ordinary complete
Orbit showed Present9FPS on3440x1440 surface. Independent nvidia-smi observation:
RTX3060Ti P0/1905MHz, about60%GPU/121W. This is a real foreground performance
failure, not the hidden-smoke low-clock observation. HUD FPS is smoothed present
cadence, not a GPU timestamp or matched A/B speedup.

## Implementation

Codex worker Harvey owns the new `native/src/frame_timing.rs` only. Fixed120
valid-sample non-overlapping batches, fixed arrays, no allocation/I/O. Reject
nonfinite/negative fields atomically; clear removes partial and complete history.
Median averages the two center values; p95 nearest rank index113. Five standalone
unit tests pass, including maximum finite values and two-batch isolation.

Coordinator integrated `native/src/main.rs`, `gfx/renderer.rs`, `ui/mod.rs`:

- Accumulate all CPU updates since presentation, not just the final update.
- Preparation includes main character/camera work and renderer uniform/upload
  work before acquire; acquire times get_current_texture wall time.
- Encode+submit uses existing measurement; present times output.present only.
- Presented interval is actual wall time, not clamped simulation dt.
- Admit only complete ready scene frames, excluding warming/failure/Menu.
  Scene entry/Menu clear batches. HUD shows resolution and completed120-frame
  p50/p95, explicitly labelled CPU wall durations including waits, NOT GPU time.

No GPU query/readback, shader, exposure or quality change. Do not add component
medians to infer frame median, or call acquire wait pure GPU execution time.
Diagnostic/smoke GPU timing remains distinct. Gaps between these CPU scopes
(event loop, UI/window title etc.) can still exist; this is attribution, not
an exhaustive GPU profiler.

## Checks And Runtime Gate

Default-Jolt debug build passed16.95s; standalone unit tests5PASS.
Own old QA window closed through Alt+F4 and closure rechecked before relaunch;
no user browser restart. New window selected uniquely from returned window IDs.
Initial click used the16x16 cursor screenshot and was rejected before input;
reobserved and selected the3440x1440 main screenshot, no guessed-coordinate retry.

New ordinary Orbit completed with120-frame HUD visible at1720x720 render /
3440x1440 surface. Observed p50/p95 CPU wall ms:

| Scope | p50 | p95 |
| --- | --- | --- |
| Preparation |86.34|88.32|
| Acquire wait |0.08|0.09|
| Encode+submit |20.26|20.85|
| Present |0.11|0.39|
| Interval |107.37|109.89|

Preparation is the dominant measured CPU scope; it can include upload-related
waiting, so this is not proof all86ms are CPU arithmetic. This was a DEBUG
executable, not shipping release performance. Do not judge optimized native vs
optimized browser from debug timings. Native character currently performs CPU
pose/skinning and BVH work in preparation, but sub-attribution remains open.
Release build76729 started; do not restart it on a polling timeout. Current
debug window remains open on Orbit, no browser tabs touched.

Debug executable SHA
6F55323084C12192CF8779D27E718B539D7FEC43016DF1D2CAA8F3B67A60372B.
Native source remains primary WIP; no main/site or native parity publication.
Full goal active. Next: validate release build ordinary foreground performance,
then subdivide preparation if still over budget. CPU sample tests alone do not
prove integration lifecycle or real GPU speed; observed HUD verifies this entry.
