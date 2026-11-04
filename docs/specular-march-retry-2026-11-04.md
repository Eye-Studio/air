# Actual Overrelax Retry Attribution

Follow-up to `specular-query-counters-2026-11-04.md`, same original frame217
capture SHA256 `7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.

## Implementation And Invariants

`rhi/specular-query-counters.mjs` supports explicit `profile: 'march-retry'`.
The final channel replaces orbital query entries with increments at the exact
failed endpoint-certification branch, immediately before retryConservative and
continue. The seven-channel/32-byte record ABI, completion marker, global pixel
addressing and first six counters are unchanged. Original float expressions,
call ordering, solver limits, certification and tolerances remain unchanged.
Tests strip instrumentation and recover every original source byte for both
profiles. Unknown profiles and mixed owner channel schemas are rejected.

The QA runner opts in only with `?real=1&candidate=query-retries`; normal GPU
startup and performance A/B remain disabled for this diagnostic profile.
No production shader, defaults, native ABI or public release changed.

## Actual GPU Result

Existing Chrome4/tab1570324723 and HTTPS server16564 reused. Exclusive QA path
`/tests/specular-query-retries-20261104-v1/tests/`. Instrumented compilation
6094.9ms, not a cold-start comparison. Two initial references, two instrumented
outputs, and two restored references all full-F16 exact. Full aggregate
summaries identical across the instrumented runs; all440492 completion markers
valid. First six counts exactly match the preceding profile.

Rejected overrelax attempts: **19634** across **14019** pixels, maximum **6** per
pixel. Log2 histogram begins `[426473,9158,4737,124]`, other bins zero.
Total root iterations486807; rejected attempts are approximately4.03% of that
iteration count. This is NOT a measured4.03% time cost, speedup ceiling, proof
of occupancy, or authorization to tune overrelaxation. Discarded samples may
have different costs and future accepted-step trajectories can change.

Omitting Expand rejected all440492 missing records; the following run recovered
with identical counters/exact output. Console errors0, Close replay finished.
No speedup or full-goal completion claimed. Root coefficient tuning is not
justified by this count alone. Existing closed cache/fission/order trials stay
closed. Further performance work needs a materially new method or actual
hardware cost attribution, not another renamed closed experiment.

## Verification

Carson owned only helper/tests; coordinator owned owner/UI/tests and real GPU
acceptance. Worker13tests passed; integrated focused42tests passed286.5774ms.
Full3344tests:3289passed,55skipped,0failed59315.1989ms. No paid Cursor retry
under the documented provider circuit breaker. No additional terminal windows,
server restart or native game restart. Original Downloads capture preserved.
