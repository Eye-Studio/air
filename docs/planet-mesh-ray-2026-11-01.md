# Shared Terrain Triangle Query

## Actual Delta

After4705cdb9's shared CPU packet builder, this adds a GPU query returning
distance, barycentric u/v and triangle id. shaders/webgpu/triangle-bvh-query.mjs
projects the EXISTING character traversal and triangle predicate. Ordinary
character WGSL, production passes, bindings and scene defaults are unchanged.
The geometry packet and query do not import browser/game/physics policy.

tools/planet-mesh-ray-fixture.mjs cooks authenticated source-aligned terrain
meshes through the shared builder and generates the kernel. It constructs
64authored camera rays plus a clipped segment and reversed ray per mesh.
Independent CPU f64 all-triangle scans read packed vertices/indices and uploaded
f32 ray values, NOT BVH nodes or generated WGSL. This is a different gate from
the completed raster fixture: actual GPU BVH nearest triangle/attributes.

## Actual Browser Evidence

Same Chrome3/tab1570325110, existing trusted HTTPS4173. Previous game owner was
already disposed/current=null/errors[] before navigating. No new tab/server or
native application instance. Shader creation+pipeline59.7ms observed, NOT a
cold-cache/multi-adapter startup comparison or production Solar compile time.

| Case | Triangles | Hits | Misses | Max Distance Difference m |
| --- | ---: | ---: | ---: | ---: |
| Near |6504|64|2|.000000313875|
| Far |78609|59|7|.000655498|

All132results include independent completion markers;1056words finite.
Omitted dispatch retains ALL1056NaNwords, independently rejected. Input,
shader and full fixture SHA identity checked. Selected triangle distance and
barycentrics are also checked against that triangle's CPU intersection, not
just a generic hit flag. Browser GPU errors[] and console errors[]. Both
readbacks unmap, owned buffers/device destroy; final phase=disposed.

Fixed predeclared distance tolerance=.005m+distance*.000003 and barycentric
tolerance=.0001. No post-result threshold change. The measured differences
above are against the SAME packed geometry, not against the bilinear field.

docs/evidence/planet-mesh-ray-2026-11-01/ retains raw report, served fixture,
exact executed WGSL, independent analysis and screenshot. Input descriptors
retain complete BVH/ray/settings hashes. Rebuild inputs from authenticated
source files using the tool below; source mesh positions/indices agree with
the earlier source-aligned-mesh evidence. No duplicate11MB derived BVH is
committed. CPU cook timings in analysis are analyzer-time observations, not
the original browser upload time or a cook-performance gate.

## Verification And Limits

28focused tests PASS: original character fixture, shared packet ownership,
canonical predicate/projection/dependency closure and two minimal Naga modules.
Independent worker supplied six projection tests and nine analyzer controls;
coordinator reviewed and reran all28. Analyzer counterexamples reject forged
identity, missing disposal/errors, poison/omission drift, markers, farther
triangle substitution, false hits/misses and inconsistent barycentrics.
No browser/native pipeline error is inferred from assembly alone: the new
browser kernel actually executed, while Naga is separately recorded.

No game shader imports or feature defaults changed. This is NOT canonical
first-root qualification, a planet-wide geometric cover, nearest-object
competition, physics generation parity, a game image/FPS fix or public release.
The mesh is still restricted to pure point-field support. The next integration
must supply complete geometric ownership or retain canonical fallback for the
whole unqualified ray prefix; do not use a local hit as a global distance cap.
Do not repeat these132rays unchanged as a new milestone.

```text
node tools/planet-mesh-ray-fixture.mjs stage <existing-HTTPS-test-directory>
node tools/planet-mesh-ray-fixture.mjs analyze docs/evidence/planet-mesh-ray-2026-11-01/gpu-report.json
node --test tests/planet-mesh-ray-analysis.test.mjs tests/triangle-bvh-query.test.mjs tests/planet-mesh-ray-packet.test.mjs tests/character-anyhit-fixture.test.mjs
```
