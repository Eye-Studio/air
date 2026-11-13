# Solar History Paired Quality And Cost

## Initial Variant: Not Accepted

One retained full Rocket RHI/device, actual camera-resident point-pair terrain,
authored UI lighting subset, 512x320 internal target and QA-frozen stochastic
tick. Six ABBAAB cohorts each used twelve warm frames and twenty-four measured
frames. Observed GPU nearest-rank cohort medians were:

| Role | Median ms | P95 ms |
| --- | ---: | ---: |
| Canonical | 12.779520 | 13.697024 |
| Candidate | 10.092544 | 11.796480 |
| Candidate | 10.158080 | 10.747904 |
| Canonical | 12.779520 | 14.090240 |
| Canonical | 12.713984 | 13.238272 |
| Candidate | 10.223616 | 12.124160 |

All six final stored HDR images were byte-identical. However, this older run
did not record phase/reset/reuse receipts or uniform snapshots for every measured
frame. Pass labels confirm which variant executed, not that every measured
candidate reused complete history. Do not qualify the observed roughly 20.5%
median difference as an accepted general speedup or ordinary browser FPS.

Four successive 0.25-metre camera-position changes correctly reset phase zero,
but all four HDR comparisons FAILED the unchanged per-component gate
(`absolute=0.0001`, `relative=0.01`, `darkFloor=0.01`). They had 1700-1702 failed
RGB components, maximum absolute error 0.0118408203125 and relative error
0.05020703933747412. These are position/reset controls, not full ordinary camera
motion: camera height and residency were not recomputed for those tiny shifts.
The owned process completed successfully in 350.15 seconds; that is execution
completion, NOT rendering-quality or startup acceptance.

`docs/evidence/solar-history-pair-rejected-20261113/gpu.zip` preserves raw HDR,
timing rows, settings, terrain field, executed tool and source provenance.
`tests/solar-history-pair-rejected-evidence.test.mjs` independently replays all
four failures and exact static images. Thresholds are not relaxed.

## Correction

The initial variant displayed the mean of an incomplete deterministic phase
cycle. That mean need not match the full quadrature, particularly after every
camera reset. The shader now uses `integrateAtmosphereSolarWarmup`: calculate
the canonical twelve-term integral once, harvest the selected weighted term
inside that same loop, and display the full result until history is complete.
This does not add a thirteenth Sun query. Complete-history reuse still uses
current extinction and the stored scattering mean.

Independent source review confirms pre-update transmission, blocked/sunless
zero terms and no extra solar query. Naming the intermediate contribution can
affect F32 fusion, so algebraic equivalence is not byte-equivalence evidence.
The actual small-pass GPU run has fourteen canonical-warmup/reuse/reset pairs,
all within the original one-half-step gate; provenance/raw replay is in
`docs/evidence/atmosphere-solar-history-pass-warmup-20261113/gpu.zip`.

The full-RHI paired driver now records every measured candidate ticket and
all packed uniform words, and requires each measured candidate to reuse completed
history. Uniform snapshots remain CPU staging evidence, not GPU readback.
Moving/reset fallback frames do canonical work: even passing their quality
controls would not prove motion-time acceleration.

## Corrected Full-RHI Result

The corrected paired run completed in 334.61 seconds with no GPU/fallback errors.
Canonical cohort medians: 12.845056 / 12.845056 / 12.910592 ms; candidate:
10.092544 / 10.092544 / 10.158080 ms. Median-of-cohort medians differs by
2.752512 ms (21.43% lower GPU time), scoped to this frozen 512x320 workload.
All 72 measured candidate tickets recorded completed reuse; each of the 144
measured frames retained all 124 CPU packed words. Exposure stayed 1.0 in this
headless workload, despite authored UI auto-exposure being enabled. These CPU
snapshots are not GPU uniform readbacks.

All six final HDR images were byte-identical. All four position/reset controls
now also match their canonical HDR images exactly, without threshold changes.
This proves the tested canonical fallback, not reuse or acceleration while moving.

`docs/evidence/solar-history-canonical-warmup-pair-20261113/gpu.zip` retains raw
HDR, receipts, timings and source provenance; its byte-identical terrain field
references the rejected-run archive by SHA-256 instead of storing another copy.
`tests/solar-history-canonical-warmup-pair-evidence.test.mjs` independently replays
the records, source authentication, shared-field identity and exact comparisons.

## Remaining Limits

Default remains OFF. Ordinary advancing ticks still invalidate the conservative
full-uniform identity; a complete production scene/depth identity and moving
reuse policy remain open. This work does not solve NVIDIA preparation time,
the reported 788x559 browser slowdown, native parity, or the full project goal.
