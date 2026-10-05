# Exact Floor Witness Optimization

Measured local browser candidate, 2026-10-05. Goal still incomplete.

## Method And Invariants

`shaders/compute/liquid-implicit-floor.wgsl:floorAdmittedKnown` first checks the
owning fluid particle using the canonical closed-ball predicate. A positive
witness certifies membership in the union of fluid support halos. A miss or
solid owner retains the original exhaustive search; this is not a distance
approximation, assumption of a filled floor, reduced water count, or coarsening.

`clearImplicitFloor` validates every active position, precision and volume in
a preceding pass. Inputs remain immutable through all five passes. Force
accumulation order, cache layout, counts, rejection and frozen rollback remain
unchanged. The shader is shared; no browser-only replacement kernel was added.

## Measurement

Test-only `tests/gpu-pass-profiler.mjs` wraps command encoders and writes actual
pass timestamps into a bounded query set. It requires the explicitly enabled
timestamp-query feature, resolves at aligned offset0, and fences resource
retirement. It does not change dispatch counts or solver parameters. Mock tests
certify host behavior, not GPU timing. The local coupled-pour harness uses
`?surface=film&implicit=1&boundary=1&duration=10&profile=1` and samples steps
0/480/900/1199. This film integration remains local WIP, not a public release.

Actual483-particle/Jolt1200-step pour, NVIDIA Ampere browser adapter:

| Metric | Before | Fluid witness |
| --- | ---: | ---: |
| Wall time for10s simulation | about87.7s |40.2381s |
| Realtime ratio |0.113977 |0.248521 |
| densityImplicitFloor at step480 |32.505856ms |3.407872ms |
| densityImplicitFloor at step1199 |51.707904ms |4.718592ms |
| All measured passes at step1199 |94.896128ms |36.306944ms |

Both runs complete, no rejection or console GPU errors. Do not equate simulation
ratio or summed pass times to game FPS. Local evidence:
`.air-agents/glass-film-gpu-profile-{baseline,witness}-20261005.json`.
Warm first-frame compilation/setup is not a steady-state benchmark.

`tests/liquid-implicit-floor-gpu.html` passes15 actualGPU cases against the
independent explicit-floor force oracle, including weighted/fractional/100m
anchors,483F/631B,64 separated spills, invalid inputs, rollback and recovery.
Evidence `.air-agents/liquid-implicit-floor-witness-gpu-20261005.json`.
Codex Archimedes source review found no concrete defect; actualGPU acceptance
belongs to these coordinator runs, not to that read-only review.

## Open Work

Still about4x slower than realtime. The next measured bottleneck is serial
`prepareSparseFilmField` (~10.1ms at step1199), followed by sparse planning and
paired-directory validation. Preserve exact CSR coverage and full rollback
while parallelizing admission; do not skip validation to claim speed.
Visual spill/volume, long interactive pouring, native runtime and frame cadence
remain open. A plain native Cargo check currently fails in joltc-sys because
CMake is absent from PATH; this is not native runtime validation.
