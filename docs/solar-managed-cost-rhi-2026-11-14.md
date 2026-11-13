# SCN3 managed history balanced frame cost

Actual D3D12 child26932 completed exit0/169.616s. Six ABBAAB cohorts with12warmup
and24measured frames each;144measured/72completed reuses. SCN3 texture identity,
current canonical-primary guard and managed submission all ran in actual RHI.
No GPU errors or texture-fallback diagnostics.512x320 render/1024x640 presentation.

Canonical cohort GPU medians:8.454144/8.454144/8.454144ms.
Candidate medians:6.684672/6.684672/6.684672ms,20.93% less complete GPU frame time.
These are timestamped frame totals, not sums of independent pass quantiles.
Canonical atmosphere median1.572864ms, history median.065536ms in this view.

CPU submit cohort medians canonical:.8155/.8001/.7942ms;
candidate:.8272/.8326/.7814ms. Host submit-to-fenced-completion medians canonical:
9.4843/9.3481/9.4694ms; candidate:7.8145/7.8819/7.8152ms. These host intervals
include event-loop/queue behavior and are not exclusive CPU execution timings.

All144recorded uniform packets are identical. All6stored HDR and display outputs
are byte-identical. Independent review found no measured-slice/route confound;
recommended uniform audit, now replay-verified. A subsequent helper guard rejects
uniform drift before returning a future report; archived execution predates that
host-only guard, and raw uniform evidence independently passes it.

## Limits And Next Gate

Both roles retain content tracking and allocated history. This isolates two
render routes, not the untracked production baseline. The scene is stationary,
frozen-clock, distant authored canonical geometry; raster Rocket is deliberately
excluded. This is NOT ordinary browser/game FPS, moving-camera acceleration,
native parity or startup acceptance. Compilation still took most of170seconds.
performanceAccepted/defaultActivated remain false. No deployment/default changed.

This establishes useful stationary frame savings with current ownership guards.
Next normal-clock selected source integration, raster/actor ownership and ordinary
host measurement; do not silently bypass those to activate this microbenchmark.

Archive evidence/solar-managed-cost-rhi-20261114/gpu.zip contains owner, source
provenance/executed driver/helper,144uniform/timing samples and6HDR/display pairs.
Large relief data remains local. Reproduce command shape from the managed RHI
document with AIR_ATMOSPHERE_SOLAR_HISTORY_RHI=1,
AIR_SOLAR_HISTORY_MANAGED_RHI=1 and AIR_SOLAR_HISTORY_COST_RHI=1, fresh output.
