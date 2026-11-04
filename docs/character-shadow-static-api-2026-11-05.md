# Static Shadow Geometry API: Component Gate Passed

## Implementation

`tools/character-shadow-specialization.mjs` specializes the pinned canonical
`engine/character/shadow-bvh.mjs` at build time. The ordinary static ESM output
is `engine/character/shadow-geometry.generated.mjs`; there is no runtime source
evaluation or per-triangle geometry-mode branch. Regenerate with
`node tools/generate-character-shadow-geometry.mjs`, then review the diff.
`--check` rejects source drift or stale output; the normal build checks freshness
before modifying its output directory. The canonical generic refit is unchanged.

This is materially different from the CLOSED constructor-flag API in
`docs/character-shadow-geometry-api-2026-11-05.md`. Do not revive that method or
attribute the earlier stripped-source 17.72% result to this maintained API.

The explicit `refitPositions(positions, modelMatrix)` packet omits unused UV
validation/stores/alias scratch, preserving all node and position words, stride,
topology and transform math. Generic material packets retain their mutable UV
and output-alias semantics. Calling the generic method on the new packet throws.
`engine/character/index.js` owns separate lazy generic/geometry packets; requesting
both can retain two 12,134,368-byte packets. GPU-plan ownership stays generic.

Browser integration is default OFF and restricted to exact loopback hostnames
with single `framePerf=1&characterShadowGeometry=1` parameters. Public hosts and
duplicate parameters cannot enable it. Existing shadow-OFF demand and GPU refit
selection are preserved. No shader, native backend or gameplay changes.

## Evidence

One actual run: `node tools/bench-character-shadow-geometry.mjs --static-api`.
Five authored FBX cases, 65,691 vertices, 94,800 triangles, 60 warmup pairs and
240 alternating AB/BA measured pairs. Raw report:
`docs/evidence/character-shadow-static-api-20261105.json`.
Canonical median 4.26445 ms -> static API 4.00115 ms, 6.1743% lower;
p95 6.25758 -> 5.518685 ms. Predeclared >=5% median/no-worse-p95 component gate
passes. All 592,498,000 geometry-word and 162,582,000 unused-word checks pass.
Coordinator independently verified source hashes and Type-7 raw quantiles.
An initial verification command used the wrong report key `candidate`; corrected
to the actual `geometryCandidate` field without rerunning the benchmark.

Final full Node suite: 3428 tests, 3373 passed, 55 skipped, zero failures,
64089.0233 ms. The earlier full run found three integration source-contract
failures: deployment trigger closure and two exact call-site assertions. Fixed
the two new tool trigger paths and updated exact assertions without weakening
the timing/demand guards. Their 18 focused tests also pass. Generator freshness
and `git diff --check` pass. No Cargo run or native GPU acceptance is claimed.

Local code-only staging: `dist/tests/shadow-static-api-20261105-v1` on the
existing trusted HTTPS server, no new server/tab. Existing foreground tab
1570325110 loaded ordinary Lab with the opt-in. Observed 120-sample snapshot:
RAF median 9.60 ms, CPU 8.80 ms, GPU 7.24 ms, CPU shadow BVH 3.70 ms;
displayed FPS approximately 90-105. A one-second W input changed movement/HUD;
no captured error logs. FBX warnings remain for unsupported SpecularFactor and
more than four skin weights. Image shows the actor and projected shadow; this
does not establish every pose/light/silhouette or shader fallback transition.
The other local scene was stopped in its menu before testing. Its earlier
~1 Hz background samples are not performance acceptance.

## Open Gates

Same foreground tab subsequently loaded ordinary Earth with terrain/Jolt resident,
atmosphere READY and reflections eventually READY. After 120 reflection samples,
GPU-frame median 28.02 ms/p95 30.17 ms; Specular median 15.73 ms/p95 17.10 ms,
CPU-total median 9.00 ms and shadow BVH 3.50 ms. No error logs. This is a night
actor/sky view, NOT the useful reflected-ground workload or matched A/B; an Up
camera input also produced an actor-occluded image. Do not promote these images
as visual acceptance or the HUD FPS as a demonstrated sustained frame rate.
Earth's GPU problem remains unresolved. Both scenes stopped in menus and the
original public URL was restored in tab1570325110; no new tabs/server/native launch.

No paired whole-frame A/B, Earth performance acceptance, all-light/pose visual
regression, GPU-fallback lifecycle, native parity or public deployment yet.
The loopback-only candidate must not be described as a shipped FPS improvement.
Primary Earth GPU and NVIDIA startup work, mobile/VR/stores and all original
goal requirements remain open. Public runtime remains b6324d952.
