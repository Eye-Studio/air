# Actual composed terrain sampler to triangle query

tools/composed-terrain-mesh-cpu.mjs builds the current authored Rocket fixture,
uses real actor/camera residency over trusted local HTTPS, and requires packet
version4. Actual source packet SHA77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945
matches the earlier full-v4 profiling source, not the coarse-only Alps fixture.
The existing EngineTerrainHeightGrid.createGeographicPatchAsync samples
scene.payload.relief.sampleHeight directly. No alternative height sampler or
new provider was introduced. CPU transaction ports are not browser observation.

256m tile at Rocket target,4m mesh spacing:4225vertices/8192triangles. This
spacing does not imply4m elevation source accuracy. Existing rebased adapter
prepares identical raster/query coordinates and derived domain. UVs remain
explicit diagnostic tile-local values, NOT satellite imagery coordinates.
Source production already builds resident mesh/render/collider patches through
createReliefTerrainPatch; this new bridge is not a replacement for those owners.

## Actual evidence

CPU source/build terminal0/5.43s including IO/residency. A body-relative64point
comparison of triangle radial height against composed CPU source observes max
absolute residual0.005830004m. This is sampled approximation, not a whole-tile
bound, GPU-field comparison or a ray-distance guarantee at grazing angles.
Max observed F32 coordinate cast error0.000003812875m is a different quantity.
The final CPU geometry bytes match the first build exactly; subsequent residual
logging did not alter geometry used by the GPU run.

Static query tool explicit `composed ray-aligned <directory>` mode reconstructs
the prepared packet and verifies saved geometry/normals byte equality before
dispatch. Actual D3D12 run terminal0/704ms. Nearest/any each64hits/2misses/1invalid;
nearest max CPU brute distance difference0.000002363642m, max27nodevisits. One-node
budget returns64EXHAUSTED/2misses/1invalid. Authored20m hits, finite cutoff,
outside-footprint negative, normals/materials/UV/facing/barycentrics and tail
canaries pass; device errors empty.49.67ms pipeline/upload is not game startup
or frame time. The sampled geometric approximation has NOT been promoted to
scalar-v4 equivalence or used to skip global/atmospheric work.

Archive docs/evidence/composed-terrain-query-20261113/gpu.zip:498228B,
SHA256b55ce24480871d172cb85fb45e936f710a3bbfa59322fbfae8b920b974312c5c.
It includes GPU raw results, prepared geometry/source snapshots and the final
CPU residual report as a separately authenticated supplemental artifact. The
index pins the original GPU capture files; archive hash authenticates additions.
The evidence test rebuilds the packet and replays statuses/canaries. No native,
physics, full-frame image, ordinary scene/FPS or production acceptance yet.
