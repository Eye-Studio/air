# Whole Winning Prefix Mask Candidate

Superseded decision: `docs/terrain-mask-body-2026-11-02.md`. Full actual body
outputs match, but uninstrumented cost gain is only 0.7414%; candidate CLOSED
without integration. Do not continue the old NEXT proof/integration work below.

## Delta And Invariants

RESEARCH ONLY: shaders/webgpu/terrain-mask-prefix.mjs, no manifest/RHI/default
installation. Unlike closed nearest-OPAQUE pruning, do not cap maxT or march to
reject a loser. Unlike closed32range consumer, no collection/sorting/root loops.

Move the IDENTICAL all-patch terrain query ahead of global relief/sphere. If
the whole possibly-winning interval[.01,terrainHit.x], INCLUDING the endpoint,
is masked by ONE valid resident patch, return that same terrain t/normal and
isTerrain1. Otherwise preserve original global query, masks, strict ties and
selection. Radius admission remains first; field/root/normal code is unchanged.

Exact-arithmetic theorem: a patch mask is an affine XZ rectangle intersected with
the positive-hemisphere halfspace. Strictly interior endpoints in the SAME convex
mask imply whole-prefix ownership. Different endpoint patches do not suffice.
An unmasked equal-distance global hit otherwise wins strict local `<`; the far
sphere root before terrain also matters. end<.01 conservatively falls back.

## Numerical Admission Remains OPEN

Finite/full-payload checks, strict inward reserve2^-17; input/origin/center/limits
<=1e15, direction<=1e15, end<=1e12, basis components<=2 BEFORE relevant products.
Direct magnitude terms stay around1e27, below f32 overflow. Margin includes bound
magnitudes; endpoint radial components<=1e15 and squared norm>=1e-6.

NOT a complete portable continuous f32 proof. Independent Hume review retains
the need for operation-by-operation error bounds, rounded-margin arithmetic,
reassociation/contraction, normalized hemisphere sign and an INTERIOR norm bound.
[WGSL numerical accuracy](https://gpuweb.github.io/gpuweb/wgsl/#floating-point-accuracy)
and [reassociation/fusion](https://gpuweb.github.io/gpuweb/wgsl/#floating-point-reassociation)
permit more than JavaScript round-to-nearest assumptions. Domain guards reduce
overflow risk but do not close the proof. No browser/Metal/DX12 admission claim.

## Executed Evidence

tests/terrain-mask-prefix.test.mjs4PASS, including actual Naga on full production
dry/wet Specular Expand/Solar modules; drift/duplicate/malformed range rejection.
Initial reserved name `patch` fixed BEFORE GPU probe. Final full2838tests:
2812PASS26skip0fail80.9601505s, concurrency4; raw full-final-tests.log. Earlier
full-tests.log predates bounded-operand refinement and is historical only.

tools/terrain-mask-prefix-gpu-fixture.mjs: controlled4patch atlas/current canonical
mask reader, actual VulkanRTX3060Ti617.42 final112rows/errors0:98admit14reject.
All129samples per admitted ray satisfy UNCHANGED mask. Cases: strict boundary,
footprint exit/opposite hemisphere-second-root/unordered interval,1e6/2^24/1e12
cancellation and out-of-domain1e16. Finite sampling is NOT a continuous proof.

Actual forced-admit control112markers/errors0 exposes898mask violations/8rays
and verifierFAIL. UUID-fresh/exact input/executor/report hashes required through
shared tools/gpu-fixture-execution.mjs (same implementation as research28a149f8).
Final evidence docs/evidence/terrain-mask-prefix-2026-11-01/{final-positive,
final-control}; earlier110row artifacts retained as historical. Wrong old UUID
verification path rejected ENOENT; actual fresh path then verified without rerun.

```text
node --test tests/terrain-mask-prefix.test.mjs
node tools/terrain-mask-prefix-gpu-fixture.mjs verify docs/evidence/terrain-mask-prefix-2026-11-01/final-positive docs/evidence/terrain-mask-prefix-2026-11-01/final-positive/run-931be9f9-f6c5-40a8-a475-e5f5266acdf7.json
```

Probe executes certificate/mask, NOT transformed body query/global-solver skip,
real terrain corpus, matched compilation or frame cost. No FPS/default/public/
native-game acceptance. Next finish/narrow numerical enclosure; exact real
body t/normal/ownership vs canonical, ties/seams/far roots/invalid/source changes,
actual skip witness, then separate UNINSTRUMENTED cost and whole-frame HDR/motion.
Do not deploy from this predicate test. Public remainsdc851dcf.
