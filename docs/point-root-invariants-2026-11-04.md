# Lazy Per-Root Scalars: Cost Rejected

Research-only source in `tools/point-root-invariants-source.mjs`. No engine,
RHI, shader registry, default or production source was changed. Stable public
73860c6d remains separate. Original full project goal is still active.

## Distinct Method

One bounded read-only shader worker confirmed the current fused single-v3
source already shares a point frame within each sample, but not repeated scalar
metadata across the root. Existing root already computes rdLen. This trial is
not the closed sky context/header validation/4x4 summary/parent reuse methods.

The actual candidate carries only four scalars through a function-local vec4
pointer: existing root rdLen, radius, outer radius and projection cosine. The
latter three initialize lazily on the first qualified local-point helper call;
no 128-byte frame is kept live, no work is eagerly added to parent-only calls.
Coordinate/latitude/reach/directional basis/4x4 node reads remain per sample.
All original expression ordering/rounding, fields, normal functions, ERP helper,
step limits, roots and source data are retained. No inter-ray/global cache.
Only the captured dry clear fused single-v3 bank is considered; no pair/wet/
cloud/full/overview admission or runtime integration.

## Actual Gate

Pinned original actual frame75 ALL5052 secondary rays, same496B uniforms and
owned current fine bound1.1448009014, not old1.3990265131. The existing captured
adapter verifies source height words before replacing that one bound word.
No data download, new server/tab/window, ordinary scene build or cold replay.

Actual NVIDIA Ampere GPU: both arms3947hits/1105misses and62178trace samples.
Candidate initializer executes5052times, exactly once per root, not all-fallback.
Every numeric geometry word (distance/residual/weight/altitude) is bit-exact.
Four generated modules validate through explicit Naga and real GPU pipelines.

Counter-free paired AB/BA20pairs, first4warmup then16measured, eight dispatches
per arm/batch. EACH of320timed dispatches owns a separate poisoned output range
and is checked against the numeric control after submission:1,616,640 rows.
No warmup-only or final-dispatch-only completion assumption. Every batch exceeds
the predeclared2ms minimum. Gate required at least5% component improvement.

Median per dispatch1.363968 ->1.359872ms, ratio0.996997 (-0.30%): **COST_REJECT**.
No demonstrated useful improvement. Errors/validation/device-loss arrays empty;
maps/buffers/querysets/device retired. Current existing Chrome tab is the finished
probe. Raw32batchdurations and all source/input hashes are tracked in
`docs/evidence/point-root-invariants-20261104.json`; raw geometry words were
compared but are not durably retained. This is component evidence, NOT whole
Specular, foreground FPS, native GPU or visual acceptance.

Reproduce with `node tools/stage-point-root-invariants-qa.mjs <absolute existing
all-active capture directory> <NEW absolute hostDist/tests/point-root-invariants-qa-name>`
then open that page and click Run Bounded Root Probe. Do not repeat unchanged.

## Decision And Next

Close this lazy-scalar method. No production promotion or cold scene cost test;
no eager/frame/private-pointer/inline retuning without a materially new compiler
or bottleneck witness. Source cleanup alone did not deliver meaningful value.

A different prospective direction is SOFTWARE workload coherence: permute
independent ray records using only input geometry, never oracle query counts,
then undo the permutation before comparing every output. This is not the closed
Direct-sky split or identical body-query fission. NVIDIA's primary guidance
identifies coherent dispatch ordering as a potential optimization, not a
guaranteed gain: [RTX best practices](https://developer.nvidia.com/blog/best-practices-using-nvidia-rtx-ray-tracing/).
Hardware SER is not assumed available through WebGPU or on this Ampere GPU;
see [NVIDIA SER overview](https://developer.nvidia.com/blog/improve-shader-performance-and-in-game-frame-rates-with-shader-execution-reordering/).
Any offline ordering gain must later pay actual GPU bin/gather/scatter costs
and preserve full-frame results before runtime admission. No sorting gate run
or FPS improvement is claimed here.

Validation: three focused source/poison/schedule tests PASS; final full Node
3079total/3037pass/42skip/zero failures,57746.2807ms. Four actual generated
numeric/timing WGSL kernels pass explicit Naga and GPU compilation/execution.
No ordinary web rebuild or Cargo rerun: this checkpoint changes research tools,
tests and knowledge only, not a production shader/backend.
