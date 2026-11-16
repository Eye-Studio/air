# Full-Range Root Stagnation Check

Result: zero-distance-progress hypothesis DISPROVED for this authored GPU
fixture. Not an FPS fix or a certificate that exhausted rays are empty.

The experimental CPU adaptive builder is not called by the ordinary scene;
its worker owner is opt-in. This check instead targets the expensive existing
GPU fallback documented in seeded-root-work-2026-11-15.md.

## Instrumentation And Execution

`tools/helpers/seeded-root-work.mjs` supports explicit `stagnation:true`.
Immediately after the existing f32 tNext calculation it records tNext==t in
private state. Bit30 of the existing work u32 stores this flag, bit31 retains
terminal exhaustion, low30bits retain sample count. No root, step, branch return
or field arithmetic changes. Covered seeds still leave zero work. Default
instrumentation generates byte-identical WGSL to the previous archived helper.
This is QA-only, not a new storage binding or production branch.

`tools/raster-seed-owner-gpu.mjs` mode `stagnation` used the same actual-frustum
512x320 fixture, full distance range, v4 packet, raw four MRTs and existing
90s owned-process deadline. Child4432 exited0 after34541.271ms, no timeout,
errors or GPU validation diagnostics. This duration is NOT a frame-cost result.

Raw seeded result: zero stalled pixels,1,989 terminal exhaustions,
12,239,052 trace-sample calls. Work arrays and all four seeded MRTs are exactly
the previous root-work receipt. Same113,473 changed/seeded pixels,50,367
untouched. No new timing claim; counters themselves change instruction cost.

## Evidence And Decision

Archive `docs/evidence/seeded-root-stagnation-20261116.zip`,31,860bytes,
SHA256 `91f450c16efdd795e27c8ae267be72bfa4058f190714bc094206712e7ecceb51`.
Only new source/owner files are stored; unchanged raw buffers/field/meshes are
authenticated references to the three existing terrain/frustum/work archives.
Manifest records actual current-run byte hashes before deduplication.
Tests verify all dependencies/hashes, raw flags/counts, exact MRTs, actual child
outcome, archived source, arithmetic erasure equivalence and native Naga.

Do not add a minimum step, clear exhausted negatives, raise iteration limits
or rerun the same stagnation check. Lack of progress in f32 addition is not the
observed failure. Safe spatial/height bounds and far-field traversal remain
needed; full ordinary browser FPS, startup and platform gates remain OPEN.
