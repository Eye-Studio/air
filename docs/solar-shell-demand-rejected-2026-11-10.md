# Rejected Daytime Solar Shell Prefix

Research commit `84df5f40b` closes the solar caller/header-prefix experiment.
It used identical canonical sphere/global-shell clipping to bypass global
validation on proven misses, while retaining the exact resident terrain query.
Source review, Naga and the controlled frame comparisons found no changed
physical output, but same-run realv3/fused terrain GPU cost REGRESSED:

| Terrain | Original ms | Candidate ms |
| --- | ---: | ---: |
| Resident |14.680064|17.334272|
| Relief-only |14.614528|17.104896|

512raw timing records cover alternating original/candidate arms and two terrain
cohorts,16warmups/48retained per mode. This is17-18% slower frozen-core GPU
cost, not ordinary game FPS. The bounded capsule omits large physical readbacks
and cannot independently requalify images/packet contents. Compiler occupancy
or register pressure was NOT diagnosed from these timings.

Canonical source, full receipt, raw timestamp/source capsule and five focused
tests are retained in the research commit:
[Rejected Experiment](https://github.com/Eye-Studio/air/blob/84df5f40b/docs/solar-shell-demand-rejected-2026-11-10.md).
The executed GPU owner exited0/errors0; no unchanged retry is warranted.

No runtime source, shared generator, settings, local build or public release
was changed by this experiment. Its temporary harness flag was removed and
prototype parked in tools, not engine shaders. Do not retry wrapper/validation
hoisting through shell-padding or naming changes. The published3eefe06a5
zero-source optimization remains active; daytime planet performance remains open.
