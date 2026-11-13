# Whole-planet far geometry prototype

Local triangle tiles alone cannot clear distant ray segments. The next OFF
representation is a complete coarse planet overview, separate from metre-local
detail. engine/world/planet-overview-mesh.mjs was implemented by the existing
Codex specialist in two bounded files and reviewed/integrated by the coordinator.
It reuses passed EngineWorld.latLonToWorld and the existing relief sampler.
No renderer/native/default registration or runtime feature is added.

Default128longitude x64latitude segments:8385vertices/16128triangles. Seam
positions/normals are copied exactly with distinct0/1 UVs. Each pole uses one
consistent longitude-zero height and exact zero X/Z; cap degenerates are omitted.
Triangle winding is outward. Global equirectangular UVs are geographic coordinates,
not proof that photographic assets were loaded. Normals are radial approximation,
not DEM slope normals. Source bounds are sampled extrema only, not conservative
height/error bounds. No clusterLOD hierarchy/streaming/HLOD is implemented yet.

## Explicit units

Body-centric center-zero positions use1000metres per numeric unit. This keeps
the far planet within a local numeric range but does not preserve metre-local
precision. Query origins, tMin/tMax and result distance must use the same scale.
The existing numeric .001 triangle cutoff therefore means1METRE here, not1mm.
This is a far-only QA query; it must NOT be passed into the metre-based paired
surface owner or substituted under a nearby character. A future runtime routing
and LOD-error policy must enforce this separation and join the representations.

## Actual source and execution

Coordinator helper uses pinned permanent10arcminute ETOPO base DEM:
SHA28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b.
8066actual height samples, observed sampled extrema[-7999.7182,5254.2518]metres.
The coarse mesh does not reproduce full source detail or composed-v4 actor/camera
geometry. Authored rays start200km above sampled triangle centroids and search
up to500km; they are not the actual game's atmospheric rays.

Three CPU tests and GPU driver command completed exit0 in916ms combined.
Nearest/any each64hits/2misses/1invalid; max75nodes/15triangles tested for nearest.
Max distance difference to independent CPU brute is0.00003756162numeric units,
which is0.03756162METRES, not micrometres. One-node budget has64explicitexhausted/
2misses/1invalid. Normals/UV/facing/barycentric checks and raw tail canaries pass,
device errors empty.56.63ms compile/upload is not frame cost or startup evidence.

Archive docs/evidence/planet-overview-query-20261113/gpu.zip:935892B,
SHA2562724e90ac9e01690df47fcea0cad81fce108a315675e4fce7eb968f12dcdc09f.
Evidence test authenticates all original file pins, rebuilds the exact packet,
replays statuses/canaries and converts distance units explicitly. Outstanding:
continuous source/LOD error policy, near/far seam ownership, true runtime rays,
actual frame image/cost, physics/native parity and production publication.

Successor CPU-only base-radial bound and coverage checks are documented in
planet-overview-lod-2026-11-13.md. They do not promote this prototype to ordinary
scene activation, shader-v4 equivalence, lighting/physics parity or FPS acceptance.
