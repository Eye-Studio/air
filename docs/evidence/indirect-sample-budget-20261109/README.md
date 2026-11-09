# Indirect Sampling Experiments

Decision: **reject default promotion**. These are four already-completed D3D12
experiments, not new GPU runs or current-source qualification. All four original
reports, pinned executed sources, compiled WGSL/requests, inputs, output images
and raw timestamps are authenticated in `index.json`. Identical blobs reuse
authenticated primary-frame/staged-sky siblings; differing source generations
are kept distinct, without substituting later repository files.

## Reconstructed Results

All times are milliseconds, medians of six warmed rounds per role in the same
fixed 512x320 Earth-primary fixture. Runs are separate experiments, not one
pooled A/B population.

| Run | Four samples | Candidate |
| --- | ---: | ---: |
| Original interleaved | 34.603008 | two 30.670848; one 27.983872 |
| Compact one/two lanes | 34.406400 | two 28.934144; one 26.738688 |
| Coherent four-sample lanes | 34.603008 | coherent 33.980416 |
| Inactive GI diagnostic | 35.684352 | disabled 4.259840 |

Each median is independently reconstructed from raw begin/end timestamp words,
then compared with every report record and reported median. Fixed-output bytes
are identical across warmup and all six rounds. The four-sample baseline shaders,
requests, inputs and full image bitmatch across all four runs.

The original driver did **not** assert live one/two selector correctness. This
archive now reconstructs the CPU pixel/tick selection from its original forced
stratum images: one is exact bits; two matches its selected opposite-stratum
mean (maximum absolute error 0.0003662109375). This is an offline check, not a
retroactive claim about assertions executed in that run. Compact executed the
strict oracle and independently passes the same offline reconstruction. The
four-partition mean has maximum absolute error 0.0004119873046875. Both use
F16-aware limits; fewer samples change variance, not the intended energy.

Coherent output bitmatches four-sample output for every saved frame. The compiled
source differs only by the five reviewed sample-major index/pixel mappings;
sampler, per-lane query slots and reduction order stay unchanged. Its ~1.8%
warmed component gain is insufficient for promotion. The report also retains
trace compilation increasing from ~12.10s to ~19.13s.

Inactive output bitmatches the complete retained zero-RGB/alpha-7.25 base image.
The four-sample kernels are identical, with the archived driver disabling GI by
consumer-uniform word 63. This 4.259840ms diagnostic is an inactive clear/pass/
traversal floor, **not** faster lighting, isolated barrier timing, or a proof
that subtracting it yields an independently measured active-lighting cost.

## Provenance And Limits

`runs.*.sourceGenerations` records every executed source hash. Original and
compact use different budget specializers/drivers; coherent adds lane-order and
updated owner sources; overhead has another driver generation. Original source
bytes are retained, including the original QA omission. Source hashes are
authenticated by each frozen report, whose hashes are pinned in the focused
test. No archived source is replaced by a later implementation.

Stored gzip hashes/lengths and decompressed hashes/lengths are checked, including
all sibling references and their retained prior indexes. Owners report closed,
drained, not lost, and no errors. Empty stdout/stderr are archived but do not
independently authenticate coordinator-reported process exit or wall duration.

No ordinary browser FPS, cold-start improvement, moving-camera/doorway temporal
quality, native parity, stability-qualified speedup, or default activation is
accepted. Controlled fixed-fixture GPU results are not whole-scene acceptance.
The original `scope` string in coherent/overhead reports describes budget mode
too broadly; this document and the independently reconstructed oracles distinguish
the actual modes instead of rewriting historical reports.

## Reproduction

`node --test tests/indirect-sample-evidence.test.mjs` authenticates and checks the
tracked archive without GPU/build imports. It includes corruption controls for
hashes, compressed bytes, paths, live selection, two-sample energy, base/alpha,
coherent/inactive equality, timestamp words and reported medians.

`node tools/pack-indirect-sample-evidence.mjs <original-gpu-dir>
<compact-gpu-dir> <coherent-gpu-dir> <overhead-gpu-dir> <new-absolute-output-dir>`
packages the existing completed raw directories only. The packer refuses an
existing destination and never launches a GPU workload or build.
