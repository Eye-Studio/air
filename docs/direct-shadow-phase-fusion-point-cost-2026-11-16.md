# Phase Fusion With Resident Point Terrain

## Protocol

`tools/direct-shadow-phase-fusion-cost-gpu.mjs` runs one owned child with a
300-second deadline. It uses system certificate authorities, not disabled TLS
verification. No browser/window/server/security changes are involved.

The new explicit phase-fusion-cost variant in direct-shadow-frame-gpu compares
the existing 240B legacy lane-query graph against its fused derivative. Other
variants preserve their prior source, protocol and environment choices.
The new route rejects candidate-only, paired or conflicting reference flags.

Point-service access is mandatory and bounded through createPointProfileFetch.
Missing point data fails rather than silently using the ETOPO-only fallback.
CPU preflight: resident ready single-parent point version3, 11833716 bytes.
This is not the multi-parent Rocket version4 packet.

Real primary-traced Earth hits, full Direct owner including producer, local,
solar and composition; 320x192, 31 spheres/13 boxes, eight authored test line
emitters, placeholder materials. No animated actor, postprocessing, native or
browser presentation. Binding7 contains no actual character geometry.

Eight modes: 0, .5, 1.5, 2, 2.5, 3, headlamp-off (-1), all-local-off (-2).
Per role/mode: 12 warm then 28 steady frames, alternating execution order;
640 raw frames/timestamp pairs retained. Every warm and steady output is
compared bytewise to the opposite role. Independent source-off controls must
prove that headlamp and line light contributions affect actual receivers.

## Fixed Acceptance

`tools/helpers/direct-shadow-phase-fusion-cost-summary.mjs` rejects incomplete,
duplicate, nonfinite or nonexact records. It uses sorted[floor(n*q)] quantiles,
including upper median and conservative P95 index. All five candidate/baseline
ratios must be <=1.05 in EVERY mode: steady median/P95, inclusive median/P95,
and warm maximum. No outliers discarded or limits adjusted after results.
These gates are narrower than game acceptance: even passing does not qualify
the previously rejected lane split against ordinary rendering.

The summary trusts exact:true and numeric records; raw output/timestamp and
source/input archive verification is additionally required before acceptance.
Independent reviewer confirmed cohort/quantile validation and noted these
scope limits. Reproducing a changed candidate is not permission to repeat an
unchanged failed trial for more favourable timing.

## Actual Result: Cost Rejected

Owned child17904 exited0 after119.595s; no deadline expiry or GPU errors.
All640 warm/steady F16 Direct outputs are byte-identical across roles.
The actual ready point-v3 packet is11833716bytes. This qualifies this frozen
full-Direct comparison, NOT ordinary rendering, Rocketv4, actor or native.

| Mode | Legacy steady median ms | Fused steady median ms | Cost gate |
| --- | ---: | ---: | --- |
| 0 | 19.791872 | 20.971520 | FAIL: median/P95 +5.96%, inclusive P95 +7.42% |
| .5 | 24.510464 | 23.199744 | FAIL: warm maximum +5.19% |
| 1.5 | 24.444928 | 23.134208 | Pass |
| 2 | 26.673152 | 25.034752 | Pass |
| 2.5 | 22.151168 | 20.643840 | Pass |
| 3 | 11.403264 | 10.289152 | Pass |
| Headlamp off | 13.959168 | 12.648448 | Pass |
| All local off | 3.670016 | 2.490368 | Pass |

No activation or unchanged rerun. Six passing modes do not override failures.
Baseline first warm frame176.488ms versus candidate23.724ms benefits candidate's
warm ratio; it does not establish balanced cold-start improvement. Timestamp
quantization65.536microseconds matters to the close .5 threshold, but the fixed
gate remains failed. Independent reviewer confirmed rejection and scope.

New fused query pipeline API wait12.279s; baseline body5.341s/character.054s.
Unchanged modules are reused by exact source/layout within this one device.
Baseline prepare41.239s and solar visibility17.142s remain substantial. These
are API waits, not portable cold-compile times or isolated driver CPU metrics.

`tests/direct-shadow-phase-fusion-point-evidence.test.mjs` independently hashes
every pinned artifact, replays all raw timestamp pairs and full output equality,
recomputes source-off witnesses and failed summary, and rebuilds all executed
baseline/fused modules. Archive uses content-addressed blobs to retain all1344
files without copying identical frames:701blobs,11994542bytes, SHA-256
`67c8a0867803ce065ea56af2ff49d74d2bd5b38ab50a7db3060366de5ea64254`,
`docs/evidence/direct-shadow-phase-fusion-point-cost-20261116.zip`.

Next DIFFERENT candidate hypothesis: mode0 producers need at most one sample,
but the fused kernel still dispatches Z5. Four lane layers guard-return. An
explicit same-source hard-mode Z1 schedule could remove those invocations;
correct depth admission and raw-state equivalence must precede any new cost
run. This is not a measured cause of the regression or a promised speedup.
Do not repeat this unchanged fixed cohort or enable the rejected split because
some modes improved. Full goal, ordinary FPS and NVIDIA startup remain open.
