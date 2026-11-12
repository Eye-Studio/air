# Optional passive frame/clock correlation

`tools/helpers/observed-frame-cohort.mjs` records monotonic host intervals around
awaited draws and raw host-receipt clock samples from the existing bounded
`gpu-clock-observer.mjs`. It starts at most one hidden nvidia-smi child for a
cohort, awaits shutdown on success/error, and retains partial evidence without
replacing the original rendering exception. Existing20s/64KiB capture and2s
close limits remain unchanged; long cohorts can have incomplete clock coverage.

Runner opt-in AIR_ROCKET_PAIR_CLOCKS=1 requires explicit point-pair diagnostic
mode. It saves per-cohort JSON alongside the actual GPU/CPU cohort reports.
The default runner retains its original direct draw loop, with no observer or
extra clock calls. No settings/counters/driver state or browser tabs change.
Observer receipt timestamps are not GPU execution timestamps or causal proof.

Inputs/state reports are marked pairClockObservation. The ordinary point-pair
acceptance reader rejects this marker independently: a passive observed run is
diagnostic, not a way to make a failed performance gate pass. Source snapshots
include both observer modules when enabled. No new qualification retry was
started; the separate targeted diagnostic is described below.

21focused tests pass across the observer, wrapper, runner isolation and archived
qualification rejection. A real idle-host control executed20awaited50ms delays,
captured12 raw nvidia-smi rows and observed child closure; settingsModified=false.
Raw control: `evidence/frame-clock-correlation-20261112/idle-host-control.json`.
This proves process/recording integration only, NOT rendered frames, GPU clock
stability during previous captures, attribution, FPS or a renderer fix.

## Targeted Render Diagnostic

AIR_ROCKET_CLOCK_STATES=failed-controls-v1 additionally requires clock recording
and Sun sweep. It records only the three previously failed states (Sun10/sky,
Sun0/ground, Sun-5/horizon) plus heavy Sun0/horizon as a contrast. It omits the
ordinary view sweep. This is a new measurement of clock/pass correlation, NOT
an unchanged qualification retry or a reduced substitute for12-state acceptance.
Both diagnostic markers independently prevent performance qualification.
Use the same atmosphere-only source selection, immutable inputs and ABBAAB
cohorts. No thresholds/candidate/defaults change based on the diagnostic result.
Do not infer historical clock behavior or causality from newly recorded data.

The targeted run is live session99983,parent11696/child13688; output
`.air-agents/point-pair-clock-diagnostic-20261112`. Poll the same owner before
starting further GPU work. It is explicitly ineligible for ordinary acceptance.
Pure `frame-clock-summary.mjs` correlates only raw samples actually inside host
frame intervals; no interpolation and no invented values for unsampled frames.
Unknown metrics remain null, malformed samples fail explicitly. Raw records and
observer truncation/status are retained; correlation alone is not causation.
