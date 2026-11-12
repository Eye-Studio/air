# Finite-Angle Regression: Pass Boundaries

Offline analysis only; no new GPU job or retry. The tool authenticates the full
rejected capture through the existing reader before consuming its raw timings.
Archive254f0f7baefdf63f12ac6929dab022f25a5fa6cc96f9796939e937c3cf0da882.

`tools/helpers/paired-pass-attribution.mjs` checks six ABBAAB cohorts,40frames
each, removes the exact8warm rows and analyzes32measured rows/cohort. Pairing
is0/1,3/2,4/5. All GPU rows must be finite, nonnegative and not truncated.
Sparse optional passes are reported with observed counts and null deltas; their
missing rows are never treated as zero-cost work.

| State | Atmosphere Median | Whole-Frame Median Delta |
| --- | --- | ---: |
| view-ground | 3.145728 -> 5.111808ms | +1.966080ms |
| sun-0-horizon | 53.084160 -> 58.392576ms | +5.570560ms |

Atmosphere pair median deltas are[2.031616,2.031616,1.966080]ms for ground,
and[6.815744,6.225920,4.521984]ms for Sun0/horizon. Primary, direct and specular
median deltas are0in both states, not a claim that every frame is identical.
The sparse exposure-meter pass has null comparison deltas, not a zero-cost claim.

This localizes the measured regression to the changed atmosphere boundary. It
does NOT establish register pressure, divergence, clocks, instruction counts or
any other hardware-level cause. Pass medians are not summed to infer whole-frame
medians. Warm-gate failures are outside this measured-row-only analysis.

Run `node tools/finite-angle-pass-attribution.mjs`. Four tests pass, including
warm exclusion, sparse rows, bad/truncated input and actual archived pair deltas.
Independent review found no attribution defect. Candidate remains REJECTED/OFF;
no default activation, deployment or unchanged rerun.
