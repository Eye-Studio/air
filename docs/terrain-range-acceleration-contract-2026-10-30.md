# Hierarchical Height-Range Acceleration Contract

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
