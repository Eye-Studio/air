# Local Conforming Terrain Preparation

OFF world-data prototype: `engine/world/packed-relief-tile-adaptive.mjs`.
It replaces whole-tile refinement with local red/green triangle subdivision.
Every marked edge is split in all incident triangles, including neighbouring
triangles that passed the error test. Shared midpoint IDs prevent T junctions.
One/two/three split edges generate two/three/four consistently wound triangles.
Triangle-count preflight and total source-call limits apply before publication.

`packed-relief-tile-sampler.mjs` now owns common frame admission, snapshots,
virtual center, radial root solve and local coordinates for BOTH uniform and
adaptive builders. This removes duplicated formulas from the uniform builder.
Prepared arrays remain caller-owned; application/native registration is absent.

## Error Policy And Controls

Accepted triangles complete13probes: centroid plus a quarter-grid including
edge midpoints/quarters. Bad triangles stop probing at their first failure and
are refined. Immutable endpoint IDs plus canonical fractions cache shared-edge
values; unchanged triangle IDs cache completed results. The training target is
max(vertexTolerance,80% of requested error), a conservative sampling reserve,
NOT a proof of unsampled error. Original requested target remains5cm.

Before returning a tile, three different interior probes per triangle validate
against the requested target. Failure returns validation-failed/null tile;
exhaustion during validation returns budget-exhausted/null tile, never an
incomplete PASS. All validation calls count in the same250000call cap.
Targets do not certify continuous error, ray roots, normals or contacts.
runtimeAdmitted/gpuCertified/interiorErrorCertified remain false.

An earlier4probe candidate reached its stencil target but failed81/35517
offset checks (max .068284709m). The13probe candidate without the reserve/cache
still failed10/38385 (max .056326472m). Neither is accepted or published as a
qualified surface. The final stronger method changes sample policy and shares
duplicate edge work, without raising caps or weakening5cm.

## Actual Retained v4 CPU Result

Same1km domain, source bytes and packed frame as the previous uniform test:

- 16974triangles /8625vertices, seven measured rounds.
- 246359source calls INCLUDING50922independent offset checks;95648edge cache hits.
- Training max .0398663480m; offset max .0448681484m, zero above5cm.
- Vertex field residual max9.17e-8m, at most2radial iterations.
- Same32768triangle/250000call caps; uniform32768triangles failed at .1366m.

One final CPU observation788.81ms excludes source construction but includes
validation. This is preparation work, not a frame-loop/GPU/FPS result. It must
not run synchronously on each game frame. Source-owned caching/worker lifecycle,
adjacent tile LOD seams, continuous error and GPU/raster/query/physics/whole-
frame qualification remain OPEN. No browser navigation or GPU job was run.

Forty focused tests pass. Topology tests check unique parameter vertices,
positive area/consistent winding, complete unit-domain area and two incidences
per interior edge. Uncached edge replay checks the cache; an aliasing profile
passes training but fails holdout/nulltile. Budget, nonconvergence and mutation
controls remain. Independent Codex review found no concrete issue in topology,
cache orientation, reserve, holdout or budget handling; review was source-only.

Reproduce: `node --test tests/packed-relief-tile-adaptive.test.mjs`.
The retained-data test reuses the existing hashed composed-control and
atmosphere-query archives. It does not assert ordinary-game acceleration.
