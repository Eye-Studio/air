# Local Monotone Root: Cost Rejected

## Decision

CLOSED, tools-only. No engine/default/native integration, full-scene build or
deployment. Do not retry unchanged bracket sizes, iterations, sign thresholds
or field tolerances to rescue this method. It made the measured root component
slower and increased field evaluations. Public runtime stays c11360f41.

## Material Method

The existing pure-point4x4 local directional calculation already produces a
signed derivative interval and a conservative reach. Only its PURE-core final
flag changes from1 to2 when an additively widened signed upper rate is strictly
negative. Blend/uncertain cases retain the original flag. Canonical rate code
still tests w<.5, so its old interpretation remains unchanged.

At most once per original root loop, positive field plus flag2 permits the
existing four-step bracketed refiner within min(.99*reach,128m,tExit). The
already traversed original prefix and local domain bound are essential: a sign
bracket alone does not establish the FIRST root. Unknown validity, endpoint
sign, width or convergence retains the complete original loop. Pure-point
weight must equal1 at EVERY refinement sample; no dropped parent/blend geometry.

tools/candidates/local-monotone-root.mjs pins five exact functions but edits
only pointFusionLocalTrace and intersectGlobalReliefDistance. The source is
current parent-elided/fused single-v3, not the rejected parent-reuse candidate.
shaders/webgpu/bracketed-relief-refinement.mjs was ported BYTE-IDENTICALLY after
newline normalization from c2ee5bc6f research. Its helper is not authority by
itself. tools/candidates/local-monotone-refinement.mjs supplies actual finite
point sampling; no resource or camera-only certificate is repurposed.

Coordinator corrected the initial requested sign predicate: multiplying a
negative upper bound by1.001 narrows it in the wrong direction. Final widening
adds max(abs(lower),abs(upper))*.001 plus .0001*rayLength. Independent worker
added an asymmetric-interval regression. These remain the old empirical f32
geometry margins, NOT a portable formal first-root certificate.

Unlike the previous exact-parent method, this intentionally seeks a geometric
zero rather than bit equality with the original field-tolerance return. Root
class/residual observations must not be mislabeled exact-root equivalence.

## Actual GPU Component Gate

Existing HTTPS4173 and Chrome3/tab1570324723 reused, no server/tab/native window
created. Real513x513 Copernicus Moscow/Alps hashes and production scene owner,
ETOPO/fine parent loaded.357 stratified authored rays/site,714total. These are
not the captured ordinary Specular caller distribution. Both sites preserve
observed hit/miss classes296/61 and301/56. Final caller-accepted roots46/52,
attempts98/114. All unaccepted roots match original words. Accepted max field
residual .000244140625/.00048828125m; max old/new distance change .150424/
.528801m. No all-pixel/HDR/image/moving/physics quality claim follows.

| Site | Original field calls | Candidate calls | Root component original ms | Candidate ms |
| --- | ---: | ---: | ---: | ---: |
| Moscow |3669|3783|46.268416|47.480832|
| Alps |4346|4412|27.918336|28.835840|

180 EXTRA field evaluations overall; component2.6204%/3.2864% slower. This
rejects further promotion now. Cost is two separate uninstrumented kernels,
same device,16samples/arm/eightABBA,32cyclic root queries/invocation. Every
dispatch re-poisons and validates output/completion before admitting its time.
Same-arm accumulated sums are stable; cross-arm root identity is intentionally
NOT required/reported (outputWordDifferences:null). This is not whole-frame
cost, FPS, cold compile time or a proof about every individual root in the sum.

Independent review found the first diagnostic counted helper convergence
before the caller's range acceptance. Final instrumentation increments ONLY
inside the actual caller return guard. Re-executed numeric-only v2 on BOTH
sites confirms the same46/52 accepted roots and counts. Both uninstrumented
cost WGSL files are byte-identical v1/v2 (asserted), so the rejected cost gate
was NOT repeated. Initial raw report is retained with its weaker counter and
inherited incorrect final identity-scope label. Final numeric scope is fixed.
Actual errors[] throughout. All workload resources disposed, same tab back at
public GROUND menu. No live GPU/compiler/worker/test process left.

## Evidence And Checks

docs/evidence/local-monotone-root-2026-11-03 retains original cost/raw report,
corrected caller-acceptance numeric report, DOM/image, final three WGSL gzip
archives and staged-file SHA256/length manifest. Same existing real-terrain
stager/driver reused with explicit local-monotone-root profile; old profiles
retain their actual source/validator tests. numericOnly skips timing explicitly.

25 focused tests/Naga PASS, including six real affected modules and paired plus
two uninstrumented cost kernels. Full Node3004total/2976PASS/28skip/0fail134.844s
preceded the final diagnostic counter/label correction; focused25PASS and actual
numeric GPU run followed. No altered production root source or cost shader after
that full run. No web/native build because this unregistered tools-only method
is rejected. Worker Wegener completed source work and bounded review, CLOSED.
Cursor breaker unchanged; no paid retry. Full original goal remains active.
