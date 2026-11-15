# Composed Relief Tile Preparation

`engine/world/packed-relief-tile.mjs` prepares caller-owned F64 local vertices,
area-weighted F32 normals, geographic UVs and indices from the shared composed
surface reference. It is OFF: no ordinary rendering, shadows or physics use it.

The tile follows the canonical virtual center reconstructed from packed camera
position/up/radius/height, not an assumed absolute sphere center. Radial fixed-
point iteration requires an explicit field residual <=0.1mm by default and
stops after12iterations. Failure throws before publishing any partial mesh.
Work is bounded to256segments per axis/131072triangles,32iterations maximum,
nonpolar/nonwrapping geographic domains and65536m local components. Mesh data
matches the existing rebased static-mesh query adapter's F64 east/up/south input.
No planet-wide coverage is inferred from a local tile or a mesh-query miss.

One field sample at each triangle centroid records interior residual maximum
and RMS separately from vertex convergence. This is sampled evidence, NOT a
continuous error bound. Accurate vertices do not qualify the triangle surface.
Before runtime use, shared geometry/error/LOD/publication contracts and real
GPU/raster/query/physics gates remain necessary.

## Executed CPU Evidence

Real retained v4 Rocket packet, latitude22.9636108..22.9736108,
longitude.02638889...03638889:289vertices/512triangles.580vertex/anchor solver
calls converge in at most2iterations; maximum vertex field residual5.75e-8m.
512centroid samples instead show maximum .6282044347m and RMS .123372985m.
This coarse tile is therefore NOT accepted as a precise replacement surface.
The failure witness is retained in the regression test, not hidden by a vertex
threshold. An initial CPU preparation observation before centroid instrumentation
was5.328ms; this is not final preparation cost, GPU cost, FPS or amortization.

Tests cover flat vertices, normals/winding through the shared packet adapter,
source/caller snapshots, geographic/work limits, nonconvergence/nonfinite
failure and the real packet's visible interior approximation loss. Existing
source/retained-GPU reference tests remain separate. No new GPU job ran.

Independent review reproduced mutation of the sampler's context as a10m frame
shift hidden by small vertex residuals. The context and both vectors are now
frozen; explicit callback-mutation controls reject all three attempts before
publishing geometry. Thirty tile/surface/adapter/packet/public-doc tests pass.

Reproduce: `node --test tests/packed-relief-tile.test.mjs`.
Input bytes reuse `evidence/composed-relief-controls-20261111/` and
`evidence/atmosphere-query-samples-complete-20261111/`; no duplicate assets.
Next is error-driven subdivision/LOD and coverage, not enabling this coarse
mesh or rerunning the rejected per-ray interval/cache experiments.
