# Specular Query Counters: Actual Frame 217

## Implementation

Diagnostic-only `rhi/specular-query-counters.mjs` instruments the exact captured
Expand source, not an ordinary renderer entrypoint. Seven invocation-private
u32 counters record function entries and march iterations. A wrapper preserves
original helper early returns and writes a completion marker plus seven counts
at the global tile-adjusted pixel index. There are no contended global atomics.

`rhi/specular-browser-replay.mjs` owns a variant-only group3 storage buffer,
clears it before every run, checks limits before allocation, reads every record,
and rejects missing markers or saturated counts. Failed compilation retires
unpublished resources; close drains work before destruction. The explicit
`?real=1&candidate=query-counters` UI disables timing A/B and never acquires a
GPU on startup or file selection. Instrumented timing is not normal performance.

## Actual Browser Evidence

Existing Chrome4/tab1570324723 was reused through existing HTTPS server16564.
Exclusive QA path: `/tests/specular-query-counters-20261104-v1/tests/`.
Input: original frame217, 788x559, 440492 pixels, 12 tiles; SHA256
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Original Expand SHA256:
`3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859`.
Actual instrumented pipeline compiled in 6141.7ms; this is not a cold-start
comparison. Two initial reference runs were full-F16 exact. Both counter runs
were full-F16 exact and their complete aggregate summaries were identical.

| Channel | Total | Nonzero Pixels | Maximum Per Pixel |
| --- | ---: | ---: | ---: |
| Body queries | 28853 | 28853 | 1 |
| Global distance queries | 28853 | 28853 | 1 |
| Point height samples | 452136 | 28853 | 435 |
| Coarse height samples | 139963 | 10238 | 266 |
| Global march iterations | 486807 | 28853 | 540 |
| Local OBB queries | 375089 | 28853 | 13 |
| Orbital queries | 57706 | 28853 | 2 |

All 440492 completion markers validated. Omitting Expand rejected all 440492
missing records with AIR_QUERY_COUNTER_COVERAGE; the next counter run recovered.
Mutating litColor produced 3 mismatched halfwords; two following references
were exact. Console error query returned no errors. Close replay finished.
Machine-readable bounded receipt: `docs/evidence/specular-query-counters-20261104.json`.

## Checks And Limits

Focused suite: 37 passed. Full Node suite: 3339 tests, 3284 passed, 55 skipped,
0 failures, 57518.0925ms. Mock tests cover caps, clearing, readback, publication,
failure cleanup, recovery, lifecycle, explicit opt-in and disabled A/B; they do
not execute WGSL. The real GPU checks above establish execution separately.
Hooke implemented the shader helper/tests and independently reviewed owner/UI:
no actionable findings. Coordinator integrated and ran actual GPU controls.
No paid Cursor retry was dispatched under the existing provider circuit breaker.

Counts show frequencies, not cost, occupancy, stalls, FPS or a driver mechanism.
No production shader, native ABI, defaults or public deployment changed. Earth
performance remains OPEN. Existing closed candidate experiments remain closed.
Completed follow-up: `specular-march-retry-2026-11-04.md` distinguishes discarded
overrelax proposals (19634/486807 iterations, not time cost). Original next gate:
distinguish discarded overrelax proposals from
accepted progress at the certification-failure retry branch in
`shaders/webgpu/global-relief.js`. Do not change solver tolerances, step budget,
float expressions or retry order merely because a count is high. Any subsequent
optimization requires exact images and counter-free same-owner cost acceptance.
