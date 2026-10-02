# Liquid Surface GPU Cost

2026-10-03: the native surface probe optionally measures actual Vulkan compute
pass timestamps. Use `--timing-samples 1..100`; unsupported timestamp features
fail explicitly. Default correctness mode requests no timestamp features.
Each case uses one untimed warmup and repeated reconstruction of the same
immutable particle/vessel snapshot. There is no CPU poll/map time in the samples.
Legacy mode dispatches four phases, fitted mode five, matching the production
owner. Only written queries are resolved. Readback still verifies the full field
and rollback, and timing reports reject numerical failures before summarizing.

The reported sum is compute-pass duration, not wall time between passes, fluid
simulation cost, rendering cost, browser performance or gameplay FPS. Repeated
static snapshots may have warmer caches than evolving gameplay. Measurements
below use RTX3060Ti, NVIDIA617.14, Vulkan, 483particles, 29791nodes, 30samples.
Only the final repetition's complete field/status is read and authenticated;
intermediate repetitions have timestamps but not independent correctness reads.
GPU contention is not controlled by this probe; use an otherwise idle device.

| Snapshot | Before Fit / Sum (ms) | After Fit / Sum (ms) |
| --- | --- | --- |
| Lift frame0 | 0.537552 / 0.772720 | 0.072848 / 0.307760 |
| Lift frame31 | 0.507392 / 0.762288 | 0.072784 / 0.327536 |
| Lift frame119 | 0.502048 / 0.746400 | 0.072752 / 0.317072 |
| Lift frame239 | 0.501296 / 0.759376 | 0.072720 / 0.330960 |
| Legacy authored seed (no fit) | n/a / 0.253712 | n/a / 0.252640 |

## Refactoring Invariant

Support radius is uniform. Directed subtraction/addition by that radius is
monotone on finite coordinates, so componentwise particle extrema followed by
outward support rounding produce the same conservative union as rounding every
particle first. The shader now performs six directed sums per fitting operation
instead of six per particle. It still checks all four components of every
particle for finiteness. Capacity, exact-fit unsnapped fallback, fixed grid pitch,
publication headers, status and whole-field rollback remain unchanged.

Forty fitted and twenty legacy actual GPU comparisons pass after refactoring,
including repeated dispatch and rollback. The independent CPU oracle retains
per-particle f64 bounds; it does not copy the new GPU extrema algorithm. The
full hot-lane parameter checks were deliberately retained: baseline evidence
identified fitting as the larger avoidable cost. Serial extrema reduction and
repeated validation remain possible future work, not measured improvements here.

Local evidence: `.air-agents/surface-timing-fixtures.json`,
`surface-timing-baseline.json`, `surface-timing-extrema.json`,
`surface-extrema-domain-regression.json`, `surface-extrema-legacy-regression.json`.
These files are diagnostics, not distributed assets or platform acceptance.

## Reproduce

Generate the actual evolving fixtures as described in glass-surface-domain.md,
then use the same fixture file, adapter and sample count for both revisions:

```text
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-surface-probe
native/target/debug/liquid-surface-probe.exe shaders/compute/liquid-surface.wgsl .air-agents/glass-lift-domain.json .air-agents/surface-timing-results.json --timing-samples 30
node native/tools/liquid-surface-timing.mjs .air-agents/glass-lift-domain.json .air-agents/surface-timing-results.json
node --test tests/water-surface-timing.test.mjs
```

For failed fixtures `accepted:false` is expected; their timings describe the
rejection path, not successful reconstruction. Do not combine these with healthy
scene timing to advertise a faster solver.

Independent Codex Laplace review found no actionable issue in the scoped shader,
probe, report and timing-test changes. The reviewer ran nine JS timing tests,
not the GPU runs. Main executed the sixty GPU comparisons, full814test suite,
shader assembly and production build. No new visual or browser FPS acceptance
is claimed for this compute-only optimization.
