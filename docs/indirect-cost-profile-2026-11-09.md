# Warmed indirect cost interventions

## Scope And Controls

`tools/indirect-cost-gpu.mjs` profiles the selected clean main checkout
09b367617ef7d837e66ba823e34705290c6c4092 (runtime38d29799d plus documentation).
It does not edit or deploy engine features. The actual Earth factory/DEM,
camera and geometry match the earlier selected receipt. Consumed scene/primary/
shade/indirect contracts and complete generated trace/direct source match.
The archived direct RGBA16F plane, including alpha, is restored before each
dispatch. A fresh real trace populates ALL four primary G-buffers; its Hit0
plane also matches the old captured bytes exactly. Neutral placeholder materials
and no astronaut/optics/frontend graph remain explicit limitations.

Two destructive interventions are confined to QA generators:

1. Canonical / flat-atmosphere / canonical. Only the sky-miss evaluation and
   solar atmospheric-color call in secondaryBounceRadiance become white. Ray
   tracing, emission, materials, Sun visibility and the four-ray mean stay.
2. Flat-atmosphere / flat-atmosphere-with-fake-secondary-miss / flat-atmosphere.
   This additionally removes real secondary hits, hit lighting, shadow queries
   and compiler-dead direction work. It is NOT an isolated traceScene timer.

All pipelines compile before warmup. Warmup uses256 untimed dispatches split
between both references. Sixteen cohorts per intervention use identical sample
serials in each A/B/A pair; the intervention order alternates across cohorts.
Each timed span batches128 identical dispatches because the tiny destructive
control was below timestamp granularity. Reported milliseconds are amortized
batch throughput, NOT ordinary frame latency. Copies/readbacks stay untimed.

Predeclared gates require at least12 stable pairs, at least80% admitted, paired
reference drift at most5%, and first/second-half reference median trend at most5%.
The initial and return reference HDR planes retained for cohort0 are byte-exact
for both interventions; altered B planes differ and all retained half values
are finite. No validation/device errors occurred. This does not establish
whole-scene image quality or a performance improvement from a shippable change.

## Actual Result

Owned D3D12 child19436 exited0 in10.878s under the existing6GiB/120s/4GiB-free/
256MiB-output guards. Real GPU timestamps and raw planes are retained in
`docs/evidence/indirect-cost-ablation-20261109/`;32 A/B/A pairs,192 timestamps.

| Intervention | Stable Pairs | Median B/Reference | Reference Median | Window Trend |
| --- | --- | --- | --- | --- |
| Flat atmosphere vs canonical |16/16|0.54190|0.443264ms|1.47%|
| Fake secondary miss vs flat atmosphere |15/16|0.01277|0.241408ms|1.43%|

The first intervention reduces this compiled workload by about46%, including
register-pressure/occupancy/dead-code effects. This is NOT an additive isolated
atmosphere cost or a game-FPS gain. The second intervention removes most of the
remaining transport, but cannot distinguish geometric queries from hit shading,
Sun occlusion and eliminated sampling. No diagnostic variant may ship.

Observed module/pipeline preparation was trace0.643s, canonical3.702s,
flat1.474s and fake-miss0.387s. Driver cache state was not controlled; these are
not cold-compilation guarantees. Per-dispatch adapter clocks/contention were
not recorded. A post-run nvidia-smi snapshot showed the host3060Ti back at
P8/210MHz/1% load; it is not clock evidence for timed spans.

## Failed Preflights And Next Action

First attempt stopped before GPU allocation because an overly broad whole-
contract comparison included unrelated research finishReactive bindings. The
final probe authenticates the selected-release index and exactly the consumed
contracts, not those unrelated outputs. Second attempt executed but rejected
zero-duration tiny-control timestamp spans. The third uses declared128-dispatch
batches; neither failed result is counted as timing acceptance.

Prioritize real radiance reuse instead of another four-point sample rearrangement
or unchanged bounded-terrain trial. The existing64x32 sky field is RADIANCE, not
visibility/irradiance. Before runtime integration, qualify a useful spatial
domain across actual room receivers/heights and Sun regimes; the previous.001m
consumer gate does not certify16m. Keep exact geometry visibility and exact
fallback for unsupported/unready/lower-hemisphere domains. Then measure the
actual cached consumer with these stationary gates and full-frame acceptance.

Do not wire the existing asynchronous field owner into every moving frame as-is.
Source inspection of engine/render/sky-radiance-field-state.mjs shows exact
JSON snapshot keys include anchor and Sun direction; set() clears current and
aborts superseded builds, while acquire() requires the exact current key.
rhi/webgpu-sky-radiance-field.mjs publishes only after submitted completion.
With changing input this can repeatedly fall back instead of providing a usable
field. The existing static/manual lifecycle tests are not a moving-frame gate.
Integration needs a frame-coherent bake-before-consumer graph contract (with
bounded preallocated resources and safe submission lifetime), or separately
proved spatial/temporal approximation bounds. Do not weaken exact keys or use
a stale table merely to avoid canonical work.

Tests: `node --test tests/indirect-cost-ablation.test.mjs tests/indirect-cost-evidence.test.mjs`.
Five tests pass, including source guards, invalid/short/drifting series rejection,
all raw pins and exact timestamp/statistic reconstruction. No game graph,
production source, native app or public runtime changed. Full goal remains ACTIVE.
Full Node suite:5480pass/38skip/0fail115.300s in
`.indirect-cost-final-node-20261109.log`. All GPU/Node/worker handles are terminal.
