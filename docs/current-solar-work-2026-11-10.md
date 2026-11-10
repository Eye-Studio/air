# Current Solar Work Attribution

## Implementation

`tools/solar-work-source.mjs::createSolarWorkSource` instruments the actual dry
Specular Solar source without replacing its physical colors, continuation
record fields or Compose. A dedicated group3/binding0 buffer stores64bytes per
full-frame pixel: four integer root-call counts, step totals, maximum steps per
root, and a tagged pixel coordinate. Private counters reset only after all
inactive exits. Unwritten lanes retain a complete poison record.

Scopes are other/surface, sky-view body, camera-to-Sun optical depth, and
atmospheric sample-to-Sun optical depth. Wrappers save/restore the diagnostic
scope without changing ray arguments or returned values. The root loop and
all physical floating expressions are unchanged. Kepler independently supplied
the source module/tests; coordinator supplied host bindings/readback validation.

`AIR_SOLAR_WORK_DIAGNOSTICS=1` is explicit tools-only admission in the regional
harness, requiring real point data and forbidding paced/queued cost profiling.
The host requests nine storage bindings only for diagnostics (ordinary layouts
remain unchanged), poisons records each frame, binds group3 only to the counted
pipeline, and checks ordinary full-frame buffers against the uninstrumented
bank. Instrumentation overhead is NOT a renderer performance measurement.

## Actual GPU Evidence

Owned D3D12 child596/session83226 exited0 in112.416s, errors[]. Selected clean
c1c61560739421e4c31c8d531f6d636d6eaaab5e, runtime3eefe06a5, true v3/fused
point field with4m resident mesh,512x320 close view, Sun36. Two terrain cohorts,
three repeated original/instrumented frames each. All84 complete Gbuffer/HDR
buffer comparisons are byte-exact and finite; all three integer buffers per
cohort are identical.63028 tagged active pixels in each cohort.

| Scope | Resident Calls | Resident Steps | Relief-only Calls | Relief-only Steps |
| --- | ---: | ---: | ---: | ---: |
| Other/surface |11469|105838|11470|105847|
| Sky-view body |50584|739407|50583|739363|
| Camera-Sun |50584|404672|50583|404664|
| Volume-Sun |607008|105366|606996|105254|

Maximum steps per root by scope:10/461/8/1024 in both cohorts. Exactly two
pixels reach a single-root maximum1024, both in volume-Sun:350,273 and412,251.
Their volume totals are1024, with other/view/camera steps0/12/8 and0/11/8.
Other high-work pixels are also retained in the raw summary. A1024 maximum
does NOT distinguish successful last-iteration return, interval exit, budget
exhaustion or numeric stagnation; no iteration/sample budget was reduced.

The repeated camera-Sun count follows the current camera-origin sky helper.
This is NOT a blanket caching prescription: `secondary-sky-origin-2026-11-10.md`
documents the unintegrated physical secondary-origin correction. A shared
camera answer must not silently replace different secondary-point queries.
Nor do iteration totals prove which scope consumes the most GPU time: earlier
tile evidence already shows why divergence cannot be inferred from totals.

## Durable Verification

`docs/evidence/current-solar-work-20261110/qualification.zip`:24169300B,
SHA256 `0b9ac513f418df64f0256fb8bda210ed82804eaf68cd3be647046c4243cf7496`.
Content-addressed storage deduplicates but retains ALL pinned sources, actual
scene/point packets, physical images, six complete integer buffers and reports.
No image/scene data is omitted from this qualification.

`tools/pack-solar-work-evidence.mjs` checks every pin, all12 source pairs (only
Solar changes), physical-buffer equality/finite values, raw integer ABI and
repeat determinism. The archive tests reject rehashed physical-color changes
and partial counter stores. Ten focused tests pass/0skip/0fail in2.991s,
including three complete dry graph source variants and standalone Naga checks.
No Cargo/full-suite or browser-window verification was performed for this
tools-only change. Three initial source tests are not a timing qualification.

```text
node --test tests/solar-work-source.test.mjs tests/solar-work-readback.test.mjs tests/solar-work-evidence.test.mjs
```

## Next Missing Observation

UPDATE: docs/current-solar-root-state-2026-11-10.md now records the actual
targeted capture. Both roots exhaust the budget without last-step stagnation;
the final step is support-distance-limited. The missing-capture statement below
is historical, not a request to repeat the same observation.

For the two actual current pixels, capture exact volume sample indices/root
arguments, return class and final solver state (t/f/trace, attempted next step,
interval end and iteration). Do not import the old synthetic finite-stagnation
guard or retry historical counter captures unchanged. The new source/input
cohort is now pinned, but the needed root-state observation has NOT happened.
No ordinary runtime, public release or full-game FPS improvement follows from
these diagnostics. All original project acceptance gates remain active.
