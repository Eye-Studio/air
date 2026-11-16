# Persisted Terrain: Actual Seam Failure

One changed pooled preparation + persistence + seam analysis completed. All
16 actual meshes are retained in evidence/pooled-terrain-seams-20261116 as
247872bytes of typed LE streams with per-stream/binary hashes, an owned manifest
and report. Read-back verifies hashes, offsets, types, counts and source/view
identities. Hashes do not establish source authenticity or current generation.
Future geometry tests must decode these files, not reprepare unchanged terrain.

Source preparation remains64317calls/4546triangles/13638holdouts/50rounds with
the original global budgets. Seam analysis adds ZERO scalar source queries.
12 synthetic tests pass; retained actual-geometry test reproduces results.

All24 neighbor pairs and9 internal four-tile corners were analyzed.12 neighbor
partitions differ. Maximum exact-real polyline separation is enclosed by
[.7444670089939398,.7444670089951418]m at pair4/8, union knot .9375. Pair9/10
reaches .606535736781m. Corners differ by at most3.62e-12m: shared endpoints do
not prove matched boundary curves. Union-knot comparison detects the defect.
Norms of affine differences are convex between knots; outward F64 arithmetic
encloses reconstruction/interpolation/norm operations. No tolerance is invented.

No seam/coverage/continuous/root/physics/GPU/FPS/runtime acceptance. The mesh
capture is published as evidence, not as a qualified engine surface. Next
conforming boundary refinement must invalidate affected source-error receipts;
skirts or welding without new source-error checks must not hide the defect.
