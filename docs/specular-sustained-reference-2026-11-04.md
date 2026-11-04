# Single-Submission Reference Replay

## Why And How

Earlier exact replay performs a map/readback between frames and observed low
NVIDIA P-states. This does not invalidate its images, but its cost numbers must
not be promoted to game FPS. New `runBatch({iterations:8})` tests the unchanged
captured pass without CPU readback between its eight frames. It does not rerun
any closed optimization candidate or change power/driver settings.

Implementation: `rhi/specular-browser-replay.mjs`. Requires timestamp-query and
GPU-resident canonical inputs. Only the reference pipelines are used. For each
frame: restore every input, poison every output halfword, dispatch original
tile/stage order, copy the complete output into an independent snapshot. A
fresh16-query set brackets the eight compute passes. Query results are resolved
once and all maps start only after the single queue submission. Restore and
snapshot copies lie outside each timed compute interval, so this is not an
end-to-end frame budget. CPU overhead, optics, primary rendering and presentation
are absent. These are not A/B-comparable timings or a measured speedup.

Iterations2..8 and total64MiB readback cap checked before allocation. Every
interval must be positive, ordered and non-overlapping. Allocation, mapping,
validation, busy/close paths retire local resources after pending maps drain.
`tests/specular-browser-replay.html` exposes one explicit fixed-eight button;
counter modes disable it in UI and handler. No GPU access on initialization.

## Actual GPU Evidence

Existing Chrome4/tab1570324723, existing HTTPS16564. Exclusive staging path
`/tests/specular-sustained-20261104-v1/tests/`, original frame217 SHA256
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Two batches: all16outputs full-F16 exact. Raw timings in
`docs/evidence/specular-sustained-20261104.json` preserve the first frames;
they are not silently removed as warmup. Intervals range20.119552..96.141312ms.
Most later intervals remain about20..24ms. Batching therefore did not make the
measured reference inexpensive; no readback-only explanation or game FPS claim.

Adjacent nvidia-smi observations: before batch P8/210MHz/30.61W/28% GPU,
after first batch P8/330MHz/31.09W/35% GPU. They are NOT synchronized clock
samples for each GPU interval and cannot establish the bottleneck. No frequency,
power, browser security, driver or profiler settings changed.

Mutation of litColor reports3mismatched halfwords; two subsequent references
restore exact. Console errors0; close completed. Original Downloads capture
preserved. No production/default/native/public changes or full-goal completion.

## Independent Checks

Mencius implemented UI/tests and reviewed owner; found two test coverage gaps,
then added timestamp identity/index/bad-interval and every-frame restore/poison
checks. Coordinator implemented owner and actual GPU validation. Mock dispatch
is not a shader oracle: byte-writer controls distinguish all eight snapshots.
No Cursor paid retry under the documented provider circuit breaker.
Full suite3353tests/3298passed/55skipped/0failed65172.7ms. Subsequent host-only
admission tightening rejects unknown runBatch option keys rather than silently
ignoring variant/omission requests; it does not change the live GPU command path.
