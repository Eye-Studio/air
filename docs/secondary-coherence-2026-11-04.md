# Fixed Secondary-Ray Ordering: Cost Rejected

This completes the predeclared value gate in secondary-ray-coherence-contract.md.
Research tools/tests only; no engine/default/public shader or scene change.
Unmodified canonical root, actual5052frame75 rays/current owned fine bound.
No scalar-context candidate, approximation, changed root math or oracle key.

## Method And Validation

Fixed8radial-incidence x4sphere-span buckets, stable original-index ties.
Ray record bytes preserved and permutation bijection checked before GPU work.
Control/candidate timing WGSL differ ONLY by output arm identity. Numeric sources
add a private query counter; every ray's inverse-mapped query count must match.
Shared uniform ABI offsets are derived/verified against current FrameUniforms.
Hash-pinned capture validates every unchanged relief word and the one current
bound replacement; unknown sizes/ABI/accessors/source anchors fail closed.

One bounded platform worker owned fixture builder/tests only, closed after
review. Coordinator implemented reusable captured-secondary-runner.mjs and
inverse/poison/schedule tests, corrected serving-dist staging and executed GPU.
Existing Chrome tab1570324723/browser4 and HTTPS server reused, no new windows.

Both actual NVIDIA Ampere arms:3947hits/1105misses,62178queries, all four geometry
words AND each original ray's query count bit-exact after inverse mapping.
Canonical-order geometry SHA3bcc3060... and query SHA6d18231c... match both arms.
The observational sum of per-warp maximum query counts drops9403->4937; this is
not measured occupancy/cache utilization and did not predict a real speedup.

Paired AB/BA20pairs (4warmup,16measured),8dispatches per arm/batch, counter-free.
EACH320timed dispatches has a separate poisoned output range checked against
the numeric control after inverse mapping:1,616,640 rows. Every batch>=2ms.
Gate required at least15% component gain before considering runtime sorting.

Median root component1.388544 ->1.859584ms, ratio1.339233 (+33.92%): **COST_REJECT**,
even WITHOUT GPU bin/gather/scatter overhead. No bucket/key/threshold/reorder
rescue or ordinary cold scene build. Reduced query-count divergence proxy is
insufficient; actual cause of regression is NOT established by this test.
Do not label it proven memory latency, occupancy or cache failure.

Four generated kernels pass Naga and real GPU compilation/execution; all error
arrays empty and GPU/maps/querysets retired. Full projection/source/input hashes,
32rawdurations and canonical geometry/query hashes are tracked in
docs/evidence/secondary-coherence-20261104.json. Raw geometry planes were compared
but are not durably retained. No whole transport, foreground FPS, native-game
or actual GPU sorting performance acceptance.

## Reproduction And Checks

`node tools/stage-secondary-coherence-qa.mjs <absolute existing capture>
<NEW hostDist/tests/secondary-coherence-qa-name> <existing absolute hostDist>`
then open the page and click Run Bounded Coherence Probe. Do not rerun unchanged.
Staging is exclusive, validates the real parent directory, copies standalone
runner with its hash and never replaces ordinary serving entrypoints.

18focused tests pass with explicit AIR_SECONDARY_CAPTURE, including actual
source/packet fixture construction; final full3097total/3056PASS/41skip/zero
failures,51258.2245ms with the same env. No web/Cargo rebuild: no runtime changes.

## Next: Hardware Evidence Before More Shader Rewrites

Current system inventory found no ngfx/nsys/ncu/renderdoccmd/PIX executable on
PATH and no Nsight/RenderDoc/PIX install in standard Program Files locations.
FrameViewSDK is installed, not a collected shader stall/occupancy profile.
No actual hardware profile has been captured.

Public HTTPS build-info rechecked this turn: revision
73860c6d124d715b7d0459ed3d3eb5d48fd50e3f, appb7532ba180/character4a2db084e1/
stylesbe87a848e6. This verifies the manifest, not a new public scene/FPS run.

Official NVIDIA Nsight Graphics2026.4 installer downloaded/verified; status and
license/install gate are in docs/gpu-profiler-preparation-2026-11-04.md. Diagnose
the actual expensive production pass before another algebra/order candidate.
Never weaken TDR, GPU counter access, browser sandbox, HTTPS or driver protection
to obtain a capture without separately resolving the corresponding permission.
