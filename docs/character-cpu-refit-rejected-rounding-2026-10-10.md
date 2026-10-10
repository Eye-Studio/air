# Rejected CPU Refit Rounding Experiment

Baseline private e3c14ef, source engine/character/shadow-bvh.mjs. The active
ordinary Lake profile attributed4.00ms to CPU shadow BVH within4.30ms packet
cost. The old042 vertex snapshot change is already in this selected tree and
does not reduce BVH refit. Do not port it again as a shadow optimization.

## Experiment And Decision

Candidate replaced the three Float32Array transform stores followed by their
finite-check reloads with local Math.fround expressions tx/ty/tz, stored those
locals to the same scratch, then checked the locals. Transform expression
ordering, validation and full triangle geometry were retained. Fourteen frozen
oracle tests including signed zero and UV/output aliasing passed.

Actual Node paired benchmark: baked-v5 position.bin/indices.bin/uv.bin,
94800 triangles, translation512.25m, identity rotation. Baseline loaded from
git show HEAD:engine/character/shadow-bvh.mjs via a data-module; candidate from
the working source. Five rounds, each120 warmup plus480 measured calls per
implementation, alternating execution order. Final complete packets compared
as Uint32 words each round and matched. Timings below are milliseconds.

| Round | Baseline median / p95 | Candidate median / p95 |
| --- | --- | --- |
| 0 | 3.9996 / 4.4354 | 4.0375 / 4.4932 |
| 1 | 4.0024 / 4.5747 | 4.0381 / 4.5968 |
| 2 | 3.9947 / 4.6638 | 4.0479 / 4.7329 |
| 3 | 4.0104 / 4.6247 | 4.0343 / 4.6345 |
| 4 | 4.0238 / 4.6774 | 4.0630 / 4.6562 |

Candidate median consistently0.60-1.33% slower. REJECTED and manually reverted;
no production code delta, build/deploy or claimed GPU/FPS/M4 improvement.
This bind-pose Node experiment is not animated/browser performance evidence.
Do not repeat the candidate merely because fewer scratch reads look cheaper.

## Review And Durable Gates

Codex Herschel readonly review completed/closed, no edits or test execution.
Address caching is not rejected by correctness, but narrowing index*3 without
a vertex-address range guarantee is unsafe; triangle limits do not bound vertex
count. Extra cache allocations need measured benefit before adoption.

tests/character-cpu-refit.test.mjs now17PASS, adding Uint16/Uint32 index subviews,
original-index mutation, mutation of returned GPU topology indices/nodes,
fresh owned snapshot consistency, enlarged pose rejection, nonfinite unused
vertex/UV rejection, byte-identical packet retention and recovery.
Independent oracle remains tools/fixtures/character-shadow-bvh-d4c8d8a.mjs.
These are host data-contract tests, not rendered shadows or native GPU gates.
Full suite986PASS/one explicitGPUskip. First rerun caught the previous turn's
validation skill exceeding its100-line entrypoint contract; shortened its live
diagnostic route without weakening the test or rewriting the frozen archive.

Next useful performance work must target substantial work/ownership: full posed
GPU refit has existing private code and needs ordinary gameplay/all-scene gates;
do not default-enable it from one fixed preview. Retain foot/headlamp consumers,
accurate BVH/UVs, multi-eye previous-pose semantics and actual CPU/GPU timings.
