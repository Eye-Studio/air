# Hierarchical Height-Range Acceleration Contract

Short-segment successor: docs/mixed-relief-segments-2026-10-31.md. Prepared CPU
query now exposes query.ancestor(bounds), sharing validated private storage and
half-open rectangle validation with exact DFS. A common-prefix node lookup
returns a wider min/max range and clipped coveredCells, without a traversal
stack. This is not geometry simplification or GPU traversal. Mixed-field CPU
coverage and two actual GPU component gates passed; full current-source root
equivalence, numeric safety, total cost and host/public acceptance remain open.

This is the next implementation contract, NOT an implemented GPU traversal,
performance result or scene/native admission. Small arithmetic/queue trials are
closed; see small-angle-projection and queued-relief2026-10-30 receipts.

## Primary References

[Tevs/Ihrke/Seidel, Maximum Mipmaps, author presentation](https://projects.tevs.eu/www.tevs.eu/files/i3d08_talk.pdf)
describes a hierarchy of height maxima, empty-space skipping and leaf bilinear
patch intersection. It also warns that hierarchy lookup overhead can lose for
small height maps. Historical benchmark numbers are not Air performance evidence.

[GPU Gems3 Chapter18, NVIDIA](https://developer.nvidia.com/gpugems/gpugems3/part-iii-rendering/chapter-18-relaxed-cone-stepping-relief-mapping)
requires a controlled crossing property before binary refinement; arbitrary
larger steps can miss thin structures. More loop state can also hurt occupancy.
Do not transplant its planar cone formula or fixed step counts into Air's curved,
mixed global/point field without new conservative proofs.

## Air-Specific Data And Invariants

PixelIsPoint N-by-M nodes define (N-1)-by-(M-1) bilinear CELLS. A base-cell range
contains all four corners; bilinear interpolation is their convex combination.
Internal nodes enclose children, including odd rectangular edge nodes. Bounds
never replace heights, filter details, build approximate terrain or touch Jolt.
Owned flat float32 values plus level descriptors are portable producer data;
GPU binding/serialization ABI and generation publication are separate gates.

Before skipping a ray interval, prove BOTH that its angular trajectory remains
inside the node support and that the complete composed field cannot cross zero.
Bounds on only the actor samples are not bounds on parent/fine/camera/moat terms.
Handle dateline, poles, latitude scaling and GPU-coordinate uncertainty outward.
Keep planar/tangent assumptions out of global curved support certificates.

Traverse closest intervals first; preserve explicit patch/primitive priority,
nearest-hit ties, below-surface rays, grazing/double roots and normal stencils.
Leaf evaluation must use the SAME scalar field, not a triangle/plane substitute.
Fallback to the canonical solver wherever a certificate is unavailable. Do not
truncate work budgets or return sky from an unproved traversal exhaustion.

## Acceptance Sequence

First: exact CPU range hierarchy, independent node/cell containment oracle,
odd sizes/edges, steep alternating nodes, signed zero/subnormal/ownership/budget.
Then: curved support/radial interval certificates and composed-layer enclosure,
with adversarial first-root controls BEFORE GPU scheduling changes. Shared WGSL
must preserve the host resource budget and immutable generation/rebase protocol.
Finally: actual GPU numeric/poison/repair, streamed replacement/rollback/menu,
same-device full image and total-frame A/B/A, browser/native/public gates.
No speedup or quality claim follows from a CPU pyramid or source build alone.

## Implemented CPU Data Contract

`engine/terrain/height-range-pyramid.mjs` exports `buildHeightRangePyramid` for
finite Float32Array nodes in -12000..10000m, dimensions 2..1025. Level0 contains
one min/max pair per bilinear cell; parents combine up to four children with
ceil-sized odd edges. The returned values own storage; level descriptors and
the result envelope are frozen. Values remain caller-owned mutable typed data.
No packet, resource binding, renderer default or collision field is changed.

`tests/height-range-pyramid.test.mjs` independently scans original nodes for
every tested range, including rectangular edges, signed zeros/subnormals,
steep/ridge fields, poisoned inputs and subview ownership. The maximum square
has11levels and11,184,808output bytes; that allocation is not admitted to GPU.
GPU support certificates, streaming lifetime and whole-frame gains remain open.

Coordinator reran the complete candidate-source suite with the existing native
Naga executable selected through AIR_WGSL_VALIDATOR: 2557 tests, 2556 passed,
zero failures, one skipped, 53.615s. CPU range tests passed7/7. The local receipt
is .air-agents/small-angle-height-range-source-tests-final.log at the root.
The earlier run without that environment variable skipped31tests and is not
the shader-validation receipt. No new ordinary-scene FPS result or deployment.

## Query And Mixed-Field Enclosures

`engine/terrain/height-range-query.mjs` validates the descriptor hierarchy and
exact parent reductions, then prepares an immutable closure with privately copied
values. Rectangles are nonempty, half-open BILINEAR CELL bounds, not node bounds.
Fully covered internal nodes reduce directly; partial nodes descend. Full-domain
coverage visits one node; a maximum-grid corner cell visits11. These are logical
node counts, not GPU timings. Validation cannot authenticate base ranges against
original samples which are not supplied to this API. The original producer and
source generation remain the trust boundary. Preparation is O(data) and adds up
to11,184,808B; repeated queries do not repeat validation or expose the copy.

`engine/terrain/point-field-range.mjs` encloses the actual layer order:

```text
height = mix(parent, actor, actorWeight)
height += (camera - parent) * cameraWeight * actorMask  // v4 only
field = radialAltitude - height
```

The v4 sum may lie outside BOTH individual actor/camera ranges. The independent
weights are deliberately not simplified to a convex combination. Callers MUST
already enclose sampled inputs, coordinates, projection/position errors, and
weights over one common spatial domain; this helper proves none of those.
Raw-node bounds first pass through boundBilinearHeightRange to include rounding
under the explicitly modeled arithmetic. Mix vertices retain w/(1-w) correlation.

The arithmetic model uses finite f32 input endpoints of magnitude<=2^100,
weights0..1, conventional round-to-nearest operations, common lerp forms and
FMA contractions. It expands endpoints outward, includes operand AND result
subnormal flushing, and reserves gamma8 absolute lerp error against operand
magnitudes rather than the cancellation-prone result. This is NOT certification
of arbitrary WGSL relaxed transformations or backend transcendental accuracy.
Those GPU/compiler/projection gates remain open before any skip is installed.

Independent review found an actual initial flaw: a subnormal camera weight
2^-149 multiplied by height2^100 gives a normal2^-49 result, whereas operand
flushing gives0. Padding only subnormal RESULTS missed0. Input enclosures now
include operand flushing; the regression and narrow exponent-domain tests pass.
The first rejected oversized-input test is domain validation, not evidence of
an overflowing admitted computation. No GPU test of these new helpers ran.

`classifyPointFieldInterval` checks a supplied field enclosure against the
canonical max(.05,abs(t)*1e-6) ACCEPTANCE BAND over the entire t interval.
Strictly positive/negative zero-free fields can still be `uncertain`: e.g.
.04..045 at t0..100, or .06..08 at t0..100000. Never infer a ray miss from this
classification alone. Angular support, field input enclosure, safe advance
rounding, nearest-hit order and future sampling/root differences are still open.

Focused tests independently scan original nodes, verify ownership/malformed
hierarchies, exercise2500randomized compositions/bilinear fields with six lerp
forms, and cover operand/result flushing, narrow weights and grazing tolerance.
These establish CPU behavior for those models, not a speedup or complete proof.

Follow-up review caught sparse Array endpoints bypassing Array.some validation;
`classifyPointFieldInterval([1,2],[,1])` had wrongly classified malformed input.
Both endpoints must now be own present finite f32 values. Sparse/inherited
endpoint regression tests reject this case before classification.

`tests/terrain-range-real-dsm.test.mjs` separately authenticates the actual
513-square Copernicus DSM SHA7f8ce707...16447a, reads original little-endian
nodes without resampling and compares48window ranges with an independent scan.
The interpolation/field helpers consume those ranges and input node bits remain
unchanged. This local test ran, not skipped; it is not a GPU/planet performance
or photographic-resolution result. No downloaded data or source heights changed.

Final coordinator suite after all review fixes:2574total,2573PASS,0FAIL,1skip,
56.293s, with existing native Naga validator selected. ROOT local log:
.air-agents/terrain-range-query-source-tests-final.log, process terminal0.
No build, native game launch, new GPU timing or production deploy was performed
for these CPU-only additions. The existing completed GPU probe tab is retained;
its results belong to the previous rejected projection trial, not these helpers.

## Closed Source Reviews

The latest bounded solar-stage review found no new exact hoist: the stage also
owns MISS sky radiance, so its11.47ms is not isolated solar visibility. Existing
sky-frame cache/cooperative/header trials already cover invariant camera terms;
reflected-hit and atmospheric-sample optical depths have distinct origins.
Do not repeat the unchanged cache trial as a fresh opportunity.

The local empty-ball proposal also remains unadmitted: the existing angular
reach assumes a radial lower envelope; below-surface balls may violate it.
An arbitrary8m guard is not a derived f32 error bound. Actor mask must be zero
throughout the domain, not just at its center. Never encode clearance as a
derivative bound, because the canonical overrelaxation overlap test would then
be invalid. A distinct certificate/advance channel is required, with fallback.
