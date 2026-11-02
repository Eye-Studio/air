# Conforming Local Relief Geometry

## Implementation And Invariants

`engine/terrain/conforming-relief-mesh.mjs` consumes only a genuine owned
`preparePolynomialReliefSource` instance (WeakSet identity, not a copied object).
It partitions the requested geographic rectangle at all existing source knots,
refines each polynomial fragment with the shared cooker, then joins ALL leaves
using `engine/geometry/conforming-rectangles.mjs`. Collinear edge endpoints are
adopted exactly, not epsilon-welded or hidden with skirts. Shared vertices sample
the canonical field once and use one f64 ECEF anchor before f32 local packing.

The existing fan bound covers inserted in-leaf vertices. Two source numeric
allowances cover canonical field versus ideal polynomial and canonical vertex
versus polynomial vertex. The common packing reserve is deducted BEFORE child
refinement; final actual packing error plus geometry and both source allowances
must fit the original target. Numerical policies remain heuristic, not formal
floating-point or GPU certificates. All admission flags remain false.

Caps remain 32768 total leaves, 66049 vertices, 131072 triangles, default16MiB
payload. Unsupported sources, generation mismatch, nonfinite/degenerate/inward
triangles and exhausted budgets reject without returning partial geometry.
The generic rectangle helper assumes a disjoint cover; that invariant is supplied
by the owned source partition and adaptive leaves, not accepted from game data.

## Reproduce

```text
node --test tests/conforming-rectangles.test.mjs tests/conforming-relief-mesh.test.mjs tests/polynomial-relief-source.test.mjs
node tools/check-conforming-relief-mesh.mjs ../single-point-cohorts-main NEW-report.json
npm test
node native/tools/validate-pro-passes.mjs
```

The checker requires the existing authenticated asset root; it does not download
or recook. Output uses exclusive creation. Raw result:
`docs/evidence/conforming-relief-mesh-2026-11-02/report.json`.
The CPU-authored packet identity32168675 is NOT the captured game GPU packet.

Three authentic Everest patches cover support edge, two-axis fade and interior
source knots. They contain44 source fragments,2631 leaves,10642 triangles and
21284 positional witnesses. Independent edge incidence confirms every internal
edge occurs twice with opposite winding; only requested outer edges are unpaired.
Parameter-area checks retain the complete requested cover. Maximum measured
error0.001018568m fits the unchanged0.005m target and each owner-leaf bound.
These are CPU witnesses, not proof of GPU/frame correctness.

Focused16/16 pass. Full3507 tests:3449 pass,58skip,0fail in43.894s. Assembly
passes (only assembly, not pipeline compilation). Independent Plato reviewed
the shared fan/error/ownership contracts; corrected cap-message assertions and
added five edge/interior barycentric samples per unit-test triangle.

`npm run build` was cancelled during `prebuild`: this isolated research tree lacks
`assets/world/terrain/global/tiles-60s/manifest.json` and preparation attempted
source acquisition. Only this invocation's verified process IDs were terminated;
no release pack or completed download was produced. No bundling or GPU
compilation occurred. The checker reads authentic data from the explicit sibling
asset root; this does not make the isolated tree a deployable game build.

The initial synthetic fixture compressed hundreds of metres of relief into a
77m square and exceeded the total leaf budget. This remains an explicit rejection
regression. Separate admitted fixtures scale heights, NOT the error target or
budgets. No claim that arbitrarily steep input always fits the fixed caps.

## Still Required

No renderer/default/RHI/native integration, GPU field correspondence, browser
image, full-frame timing or deployment. No global/polar/moat coverage; the real
whole-world512-chunk projected-error admission is still unresolved. This is a
local geometric building block for terrain LOD, NOT an Earth FPS fix. Next work
must establish GPU correspondence and bounded visible-world ownership before
replacing any production ray path; do not publish a disconnected patch as a world.
