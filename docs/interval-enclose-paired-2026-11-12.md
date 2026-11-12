# Paired enclosure component comparison

The prior sequential8..17ms versus1.6..2.2ms observations were NOT a causal
speed claim. This follow-up alternates original and compact variants on one
device with identical buffers, layouts, inputs and ordered ten-pass schedule.
Six pairs use AB/BA/AB/BA/AB/BA; first-use pair is retained, not discarded.
No user Chrome tabs were changed. No other owned GPU test ran concurrently.

Command: set `AIR_RELIEF_COMPACT_ENCLOSE=1` and `AIR_RELIEF_COMPACT_PAIR=1`,
then run `tools/relief-cover-refine-gpu.mjs` with Dawn and a fresh output path.
RTX3060Ti/D3D12 child21240 exited0 in54.320s. All12x2461rows match the coarse
and merged reference records,819refined/1642skipped.13resources destroyed,
no reported GPU/device errors. Independent read-only review found no source
cloning, dispatch selection or resource ordering blocker.

| Pair | Original ms | Compact ms | Compact/original |
| --- | ---: | ---: | ---: |
| 0 | 1.769472 | 1.638400 | 0.925926 |
| 1 | 1.835008 | 1.572864 | 0.857143 |
| 2 | 2.359296 | 1.572864 | 0.666667 |
| 3 | 1.835008 | 1.900544 | 1.035714 |
| 4 | 1.769472 | 1.572864 | 0.888889 |
| 5 | 1.769472 | 1.638400 | 0.925926 |

Five pairs improve, one regresses3.57%. This does not establish uniformly
better timing or a whole-frame FPS improvement. Large prior sequential gain
cannot be attributed entirely to the substitution. Candidate pipeline API
preparation sums24.128s, original29.048s; candidate compiled first, original
second. Not randomized/cold-cache compile acceptance. Startup remains OPEN.

`tools/relief-compact-pair-evidence.mjs` independently checks source-only
substitution, raw12work/timestamp captures, strict roles/order and reported
totals against authenticated references. Three tests include role/timing,
module, output and timestamp corruption controls.
Raw archive `docs/evidence/relief-compact-paired-20261112`:281065bytes, SHA256
`d52f6bbcc7512221ffe287cb416b309dd730f5282ac51c413963016fd518b664`.

Still OFF QA: the interval core is not imported into ordinary renderer RHI.
This improves a possible future bounded-query component, not today's scalar
terrain shader. Next work must bridge canonical-graph compatibility and actual
renderer cost; do not repeat this unchanged microbenchmark or claim Rocket3FPS
fixed. See `docs/relief-atmosphere-integration-audit-2026-11-12.md`.
