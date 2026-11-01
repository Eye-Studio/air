# Coarse Flat-Field Witness Blocks Exclusive Promotion

## Decision

Do NOT promote the ffd4bc77 exclusive Earth mesh path to default, native or
public use. Its measured10.289ms GPU median is not a quality-preserving speedup.
Frame/header/generation admission checks ownership, not geometric fidelity.

Independent Codex reviewer Arendt found, and coordinator reproduced, the actual
production-cover default counterexample. `cells=16,maxLeaves=512` and one refined
camera cell leave other faces at level0. Even perfectly flat canonical relief
then has planar chords tens of kilometres below the sphere.

## Reproduction

```text
node tools/check-planet-mesh-flat-error.mjs
```

Uses actual `createPlanetMeshCover`, radius6371000, sampleHeight0, one
pz/level16/x32768/y32768 refine address, actual packed local f32 positions.
FAIL against the necessary1m flat-field budget:189 chunks/102518 triangles;
worst nz/level0/x0/y0 triangle328, indices127/144/143. Radial centroid deficit
21860.914833195508m, lat-2.3777278055135604/lon177.62022210589387. Maximum vertex
packing error0.244018234m is NOT the geometric approximation error. The radial
ray through this centroid hits the triangle that far inside the exact sphere.
This command intentionally exits nonzero while the blocker remains. It is a
necessary-condition diagnostic, not proof for a nonconstant composed source.

The error originates in planar triangle authority and absent field-error-driven
refinement, not float32 planetary translation alone. Repacking, header fixes,
normals, more shaders, warm caches or unchanged component timing cannot fix it.
Local source-aligned bilinear-grid experiments do not certify the global cube
cover selected in the ordinary host. Existing topology/budget tests9PASS and
the host all-view tests remain useful but insufficient.

## Required Next Work

Establish bounded canonical radial-field error for visible surfaces, shadow
queries, seams and LOD changes without globally exploding memory/cook costs.
Coarse geometry cannot be the authoritative planet hit merely because its TLAS
is valid. Evaluate conservative curved/source primitives or certified adaptive
representation; screen-space primary LOD alone does not certify solar/reflection
visibility. Do not merely raise leaf/vertex caps or lower visual quality.
Then verify actual normals, moving/HDR and whole-frame costs against the same
source. No more timing of this unchanged coarse authority as a release candidate.

Arendt completed read-only review and9focused CPU tests, then closed. Coordinator
added and executed the diagnostic. No GPU/compiler rerun or renderer behavior
change in this rejection step. Existing public renderer remains unchanged.
