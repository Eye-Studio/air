# Water-Free Direct Scratch

## Implementation And Invariants

`shaders/webgpu/ray-direct-transport-builder.js::compactOpaqueDirectTransport`
projects the canonical five-stage Direct graph onto a16B record containing
color at0 and solar visibility at12. Only `primaryWater === false` selects it
in `ray-pass-manifest.js`; the compactor itself rejects any graph not explicitly
water-free, wrong stage order/ABI, raw untiled input or repeat compaction.
Default/water-enabled graphs retain816B records and all five shader sources
are byte-identical to dea6816f. Native stays on the original monolithic path.

Five stage IDs, depth1, tile-major order, binding groups, bounds and readiness
remain unchanged. The RHI already allocates from graph.manifest.bytesPerPixel;
no parallel host hard-coded stride or new resource pool was introduced.
128x128 Direct scratch is262144B instead of13369344B (51x less storage,
NOT51x faster rendering). Water/Lake scratch is not reduced by this variant.

Each stage reloads the immutable primary Hit, camera and ray from the same
Gbuffer/uniform snapshot. Prepare stores sky/ring color or zero and visibility1.
Local/visibility/solar skip sky/ring, use the exact canonical shade functions
with the original full shadow flags. Compose performs original primary-water
attenuation once. No new light equations, sample changes, shadow proxies or
resolution reduction. RHI still rejects later water topology before frame work;
changing a scene's topology requires recreating the capability-scoped renderer.

## Reproducible Checks

`tests/direct-compact.test.mjs` covers selection, layout, immutable projection,
fail-closed input, bounds/reconstruction, exact canonical shade functions and
fixture compilation. `tests/direct-water-capability.test.mjs` Naga-validates
world/no-world variants. Assembly11 passes/build app.8649377fdb PASS.
Final full suite with explicit Naga:1248tests,1247PASS/0FAIL/1SKIP.

`node tools/direct-compact-fixture.mjs .air-agents/direct-compact-fixture.json`
generates inputs for `tests/direct-compact-gpu.html` (serve repository root over
trusted local HTTPS). Actual production entry/shade functions compare old816B
versus16B with deterministic external lighting/primary inputs. Real Chrome GPU:
42pixels/168RGBA words, max error0, five omitted-stage controls rejected.
Two distinct frames reuse NaN-poisoned scratch over partial4x2 tiles in7x3 output.
An initial fixture bind group incorrectly included an unused input in old compose;
it failed, was corrected, then passed. This is not full-scene pixel equivalence.

## Measured A/B/A2

Same Chrome tab, trusted HTTPS4202, `qa=lab-front&framePerf=1&gpuPassPerf=1&gpuStagePerf=direct`.
Fixed date/camera/scene seed0x414952, canvas1689x1221, unchanged video settings,
all requested base groups ready; fresh120 samples, no query truncation.
A/A2 app.ae18b7007a, B app.8649377fdb. Images inspected: same outward authored
back-of-suit witness, not front/visor acceptance. No new app/GPU error observed.

| GPU Median (ms) | A | B | A2 |
| --- | ---: | ---: | ---: |
| Full frame |18.48-18.55|15.53|18.55|
| Direct prepare |1.18|0.26|1.18|
| Direct local |5.96|5.11-5.18|6.00|
| Direct visibility |0.56|0.13|0.52|
| Direct solar color |0.66|0.13|0.66|
| Direct compose |0.66|0.33|0.66|
| Specular |8.06|8.00-8.03|8.06|

This is about3ms less GPU work in this instrumented view, not a universal FPS
gain. CPU remains17-19ms: character update~5ms and shadow BVH~6-7ms are major
costs. Overall frame intervals remain~19-20ms. Stage instrumentation changes
pass boundaries; ordinary grouped behavior needs its own measurement.

Observed lab compile B265/2024/365/104/53ms versus A292/2145/386/362/100ms.
A2 cached phases4-8ms: these are not cold-cache compiler speedup evidence.

Ordinary Rocket grouped-pass smoke check with app.8649377fdb, same output size:
full glass/specular/atmosphere ready, image inspected, no new console/GPU errors,
120 rolling samples GPU16.12ms/p9516.12ms, Direct5.37ms, glass1.64ms,
specular3.21ms, atmosphere3.47ms, HUD~66FPS. Free camera/character cost0.
World phase differs from the fixed Lab A/B; do not mix these into one benchmark.
Observed Direct compilation5885/10192/1457/1099/3ms still fails fast-start target.
Early~100FPS before reflection readiness was not accepted as full performance.

## Delegation And Open Limits

Cursor compact-direct-review-20261025-v1-862731a7 terminal timed_out150.657s,
no report/edits/scope violations. No paid retry; coordinator performed source,
Naga, numerical GPU and runtime checks. Do not claim independent review passed.

Full100FPS, fast compilation on every adapter, all-scene/M4/native parity,
water/world/XR and rocket mission gates remain open. Public deployment is a
separate acceptance step; this branch push does not by itself publish the site.
