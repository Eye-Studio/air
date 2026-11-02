# Composed Terrain Fragment Interpolation Error

## Implemented Change

Research continuation of primary-view LOD, not an enabled renderer feature.
The previous whole-cell height RANGE is a safe but poor interpolation-error
bound: even a perfectly representable slope has a large range. This step adds
source-polynomial residuals and actual meshes of point-to-parent fade bands.

- `engine/terrain/bernstein-patch.mjs`: bounded immutable tensor Bernstein
  patches, exact-arithmetic degree elevation/add/product/scale, deCasteljau
  evaluation and parameter restriction. Degrees <=16 on each axis, <=289
  coefficients. It reports a coefficient hull and heuristic arithmetic margin,
  never an interval/libm/GPU certificate.
- `engine/terrain/blended-height-error.mjs`: bilinear source patches and the
  actual parent+(detail-parent)*smoothstepX*smoothstepY polynomial. Rectangular
  nested blends preserve the polynomial, not a fit to four sampled heights.
  Subtracting the corner bilinear interpolant yields a Bernstein residual;
  its coefficient hull encloses every residual in exact arithmetic.
- `engine/terrain/source-aligned-planet-mesh.mjs`: one shared geometry cooker
  now serves the original PixelIsPoint API and new `createPolynomialPlanetMesh`.
  It restricts the polynomial before each subdivision and supplies its height
  residual to the existing spherical Cartesian interpolation bound. Topology,
  dyadic edge ownership, local f64-before-f32 packing and budgets are shared,
  not copied into a second cooker.
- `tools/check-blended-height-error.mjs`: real-source CPU model/geometry and
  legacy mesh-byte regression check, with explicit nonfinite rejection.

Input fragments MUST already be split at EVERY source-grid knot, clamp and
min-distance blend branch. A cubic restriction is built from smoothstep values
and endpoint derivatives, not sampling. Constant weights are explicit. This
does not model a camera's radial moat or GPU frame projection automatically.
The polynomial mesh API is a geographic fragment, not a fabricated point grid;
its logical [0,2]^2 domain only reuses the common dyadic topology machinery.

## Actual Source Evidence

Final report: `docs/evidence/composed-height-error-2026-11-02/report.json`.
Uses the same authenticated authored Everest data as the older pure-point
mesh fixture: actual NOAA ETOPO/fine parent and Copernicus point grid513x513.
Point SHA3a3b8151e85d1e36c5d697561a3c3e4ff6d8f14c9694a00a73562c6b78d352f6,
composed CPU packet SHA32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da.
These are NOT the separate captured game's GPU packet13691c... or its rays.
No source download, cooking, new server/tab/window or GPU run was needed.

All132 fragments stay within ONE fine-parent bilinear cell with fine weight1;
the checker verifies that precondition. They include west/east and north/south
point fade bands and two-axis corners, not only the old weight1 interior.
38148 independently sampled canonical `relief.sampleHeight` checks have zero
model/bound failures, maximum model difference1.240915e-8m. Fixed model check
limit1e-5m was not tuned after running. Sampled residual against a corner-only
fit reaches0.479337m; omitting blend causes38008 control failures and corner-
only fitting causes35596. Controls are numeric, not performance observations.

Four actual fade-band meshes use the unchanged0.005m positional budget:

| Point cell x/y | Leaves | Triangles | Returned bound m | Maximum sampled actual error m |
| --- | ---: | ---: | ---: | ---: |
|0/0|4|16|0.00361306|0.00021474|
|31/31|256|1024|0.00228605|0.00028939|
|480/495|334|1351|0.00499334|0.00052416|
|511/511|1|4|0.00441664|0.00045858|

4790 packed-triangle barycentric witnesses compare to the actual composed CPU
sampler, not only the polynomial evaluator. No violations. Source consistency
is sampled, not a universal floating/geographic or GPU correspondence proof.
Positions and indices of BOTH pre-existing real near/far pure-point fixtures
rebuild to their exact archived hashes after the shared-cooker refactor.
That preserves old bytes; it is NOT a new execution of their old GPU gates.

## Verification And Limits

30 focused tests PASS, including degree/product/restriction identities,
independent direct scalar blends, nonlinear packed geometry, old grid behavior,
ownership, invalid input, overflow and budget rejection. Independent Bacon
implemented core math/tests and reviewed integration. Coordinator fixed two
review findings: nonfinite proof samples could evade comparisons, and expanded
height bounds could overflow. Overflow has regression tests; the final real
checker also reran after both guards. No issue was waived.

Full final Node suite3481tests/3423PASS/58skip/0fail76.812s. Full log retained
beside final report. No ordinary/native application, GPU precision, image,
whole-frame performance, public deployment or shader-startup gate was executed.
All new geometry admission/arithmetic flags remain false.

This does NOT yet make the actual global v3 screen-error plan fit512 chunks.
Still needed: automatic source/blend-knot partitioning, full global/fine/point
coverage and polar/seam policy, actual GPU field correspondence, inter-fragment
joins, camera-moat handling, native ownership and real render admission/cost.
Do not assign the per-fragment residual to an entire cube cell or substitute
these four meshes for the world. Old global/range/sky/corner-cache rejections
remain closed. Original whole game/world/native/water/VR/performance goal is
ACTIVE/incomplete; production FPS is still unresolved.

```text
node --test tests/bernstein-patch.test.mjs tests/blended-height-error.test.mjs tests/polynomial-planet-mesh.test.mjs tests/source-aligned-planet-mesh.test.mjs tests/spherical-bilinear-error.test.mjs
node tools/check-blended-height-error.mjs <existing-workspace-with-authenticated-assets> <new-report.json> mesh
```
