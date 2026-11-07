# Complete Tile Query Profile

## Scope And Outcome

The previous continuation made progress by rejecting the masked cache's total
GPU cost. This continuation profiles the complete retained ordered Prepare
query stream from one tile, rather than twelve selected expensive queries.
It does not change ordinary rendering, settings, shader budgets or deployment.
The full platform-parity goal remains active and incomplete.

Final guarded child 13932 exited 0 in 4.854 seconds on NVIDIA RTX 3060 Ti,
D3D12, driver 32.0.16.2114. All 11,463 roots (5,719 hits and 5,744 misses)
match the independently retained canonical roots byte-for-byte in all five
outputs: warmup, original-before, full-range calibration, batched and
original-after. Poison tails, zero-direction and omitted-dispatch controls
pass. No GPU or cleanup errors were reported.

Timing is NOT accepted: the unchanged full dispatch measured 20.905984 ms
before and 3.145728 ms after. Relative baseline drift is 1.476839237, above
the explicit 0.05 limit. Both relative ratios are null; ranking is disabled.
Eight fixed warmups did not establish a stable baseline. One range has equal
timestamp endpoints and remains unmeasurable, not a zero-cost result.
No FPS, hotspot ranking, production speedup or portable cost claim follows.

## Implementation And Invariants

- `tools/body-query-profile-stage.mjs` adapts only the pinned entry point,
  preserving all helper code and workgroup size 64. Group 3 binding 2 is a
  16-byte first/count/total/reserved uniform. Overflow, bounds and reserved
  guards precede global query/result indexing.
- `tools/body-query-profile-dawn.mjs` runs the unchanged original and the
  diagnostic ranged pipeline. Twenty-three contiguous batches cover all
  queries in original order. Each submission is independently fenced; the
  range span includes CPU submission gaps. Batching changes occupancy and
  entry ABI and therefore cannot allocate the complete frame's cost.
- Query SHA-256 is
  `0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d`.
  Reference-root SHA-256 is
  `0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36`.
  The Solar input fixture is not relabeled as Prepare input; the complete
  Prepare stream has independent retained provenance and an exact hash pin.
- `tools/body-query-profile-readback.mjs` checks every output, dense coverage,
  tails, timestamp order and measurable calibration; a drift above 5% suppresses
  ratios/ranking. Even a stable diagnostic cannot set performance acceptance.
- `tools/gpu-clock-observer.mjs` owns one hidden passive `nvidia-smi` process,
  bounded output, a 20-second wall and bounded stop. It changes no settings or
  counter policy. It signals only its own child handle. Job inheritance is
  not independently attested and is reported accordingly.
- `native/tools/profile-dawn-sky.ps1 -Standalone -BodyProfile -RootQueries ...`
  retains the existing 6 GiB / 120-second / 256 MiB ownership limits. A 288-case
  routing matrix rejects competing transports, labels and fused mode.

## Measurement Health

CPU queue-fence walls agree with GPU intervals: before 21.7312 ms, after
3.2771 ms. No measured GPU interval exceeds its enclosing host wait.
This does not demonstrate a timestamp-unit conversion error.

The passive observer retained 32 rows and observed its owned child close after
one stop signal, without timeout or errors. P0 and P5 states both occur during
the capture. These are 100 ms host-receipt samples, not synchronized per-pass
frequency measurements; they do not prove a driver or clock-state cause.

Do not run more unchanged warmup/batch sweeps until one looks favorable.
Next work must establish measurement health with a continuous representative
frame/workload and then profile the complete rendering path. Do not activate
the rejected cache variants or optimize from this invalid ranking.

## Retained Evidence And Verification

`docs/evidence/body-query-profile-20261107/` contains the final report, compressed
artifacts and owner receipt. Raw final report SHA-256:
`6d935682d80caf444de8772dced75f0adaeac559846e4fce95bfcfb593e761f8`.
The `unstable-before-clock-observation/` and
`unmeasurable-shared-encoder/` subdirectories preserve earlier rejected
measurement setups. Intermediate superseded exploratory runs are not promoted
as retained proof.

Verified locally:

```text
node --test tests/body-query-profile-stage.test.mjs tests/body-query-profile-readback.test.mjs tests/gpu-clock-observer.test.mjs tests/nsight-dawn-guard.test.mjs tests/relief-domain-masked-readback.test.mjs
node native/tools/validate-pro-passes.mjs
```

44 tests pass, zero skips; assembly succeeds. Independent read-only review
found no actual false-green or observer lifecycle leak. Assembly is not GPU
execution. No browser image, full-frame timing, native/Metal parity, complete
test suite or production performance acceptance was performed here.
