# Root-Local Cell Reductions: Stable Benefit Unproven

## New Method, Not A Closed Retry

The previous turn made progress: actual active712 Expand counters and unmodified
stage timing narrowed the expensive work. Read the decision ledger before this
trial. A bounded independent reviewer found no simple exact rewrite justified by
those counts. A more specific follow-up confirmed that the previous global CPU-
prepared summary table and four-scalar root metadata cache did NOT implement this
root-local repeated-cell mechanism. This is one new trial, not a warm retry of
either closed method. No production/default shader changed.

`tools/point-cell-range-reuse.mjs` pins three current fused single-v3 functions.
Inside `pointFusionLocalTrace`, it retains the original four-row reduction loop
byte-for-byte and caches ONLY its six dx/dy/height range words. One function-local
struct belongs to ONE `intersectGlobalReliefDistance` call. WGSL zero initialization
starts invalid; validity is written only after a complete reduction. Key includes
descriptor plus firstXY, not just a cell index. Immutable node binding and an
identical key imply identical reductions. Nothing is cached across rays/roots,
frames, sources or descriptor changes. All eligibility guards, safe reach, blend,
direction, fields, normal differences, solver steps and roots remain original.

`prepare-point-cell-range-replay.mjs` decodes the exact saved712 and creates the
request. Native `query_probe.rs` admits exact capture/original/candidate hashes.
The new `point-cell-reuse` mode compiles original and alternate Expand with the
same THREE groups; no counter buffer/instrumentation exists in this trial.
Original tile/stage order, immutable inputs, output poisoning and restore retained.
ABBA repeated ten times gives40runs; first8warmup,16measured per arm. The entire
captured Specular chain, not merely the reduction helper, is timestamped. Every
image is checked in full against the SAME Vulkan original image. Failure reports
now write before early exit; this failure-retention cleanup is build/unit checked,
not a new GPU failure-path run or a retiming of the passing trial.

## Actual Result

RTX3060Ti/Vulkan, active712/full788x559/12tiles. Process exit0. All40 full images
bit-exact to Vulkan original SHA
`fbbe4dc82b6651c2a6505519a9e0964e03731c509ed084bc7952a83d5ad1c3b4`.
Each still differs from captured Chrome by29784halfwords/maxabs0.0009765625,
nonfinite0. No browser/cross-backend/root-word equality or moving-scene acceptance.
Cache hit frequency is NOT instrumented; do not invent a hit-rate/loading claim.

Original Expand SHA3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859;
candidate4a793343e7641b16f1e141acbc2d7984bdff75aeba3cd79f7b9dd4a7422493b6.
Exact request and all40 report objects retained in compressed evidence; the final
cost JSON independently regenerates from them in a Node regression. Per-report
adapter/capture/expected-output identity must agree. Shader bytes are retained in
the request and enforced by native pins, not repeated inside each timing report.

| Statistic | Control | Candidate |
| --- | ---: | ---: |
| Aggregate type7 median ms | 22.239936 | 20.677744 |
| Aggregate p95 ms | 62.008328 | 55.57932 |
| Adjacent-pair median ratio | 1 | 0.9968233868 |
| Candidate faster pairs | | 8 of16 |

The predeclared aggregate5%median/no-worsep95 gate technically passes (.929757/
.896320 ratios). HOWEVER, large control/candidate outliers yield almost NO median
adjacent-pair gain (~0.32%). Therefore this is NOT established stable causal
performance improvement and NOT a reason to ship/default it. Preserve both
statistics, not a cherry-picked7% headline. Do not rerun unchanged to rescue the
result, sweep cache layouts or infer register-pressure mechanisms without evidence.
No game FPS, whole-frame cost, startup, native-game/Metal or public acceptance.
Observed alternate compile2093.59ms vs original202.23ms is uncontrolled cache/API
wall, not a cold compiler regression or gain claim.

## Verification And Review

Seven focused Node tests PASS (three new source/cost/actual-archive tests and four
existing native-record tests). Native55PASS including actual712/counter request,
new exact cell request and wrong-hash rejection; final build checked separately.
No full Node suite/web rebuild repeated for these tools-only changes. Actual GPU
source compilation/execution is distinct from the native build's general Naga pass.

One read-only Codex reviewer identified discarded failure evidence and mixed-
provenance analyzer acceptance. Both fixed; regression rejects changed adapter,
capture and expected output. Reviewer verified the root-local key/lifetime and
schedule; no edits/GPU tasks delegated. Cursor executor breaker unchanged.

## Decision And Next

Candidate stays research-only: STABLE_BENEFIT_UNPROVEN, not promoted. The original
goal remains active. Reuse this evidence rather than repeating a cache trial.
Next shader optimization needs materially different evidence (hardware stalls/
occupancy/actual caller attribution), not another scalar/cache/order/fission guess.
Temporary NVIDIA counter access was approved but NOT changed; current Computer
Use forbids automating access settings. A concise manual-action request is pending.
Do not bypass UI-policy/security restrictions or block unrelated useful work.
