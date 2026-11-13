# Triangle terrain: actual integration boundary

The new paired owner is not yet a scene renderer. Production rigid surfaces in
rhi/webgpu.js drawRigidSurfaces run after primary lighting into fxColor and
existing G-buffer targets. Simply drawing a terrain tile there would retain the
expensive scalar primary and atmospheric queries, possibly double the surface,
and would not provide a performance solution.

Actual primary intersection is traceSceneResult/traceSceneEx in
shaders/webgpu/ray-scene.js, through intersectGravityBodyHit and the generated
scalar-v4 specialization. Atmospheric Sun visibility uses intersectGravityBody
from ray-atmosphere.js opticalDepthToSun/bounded integration. Both consumers need
the new representation, not only visible primary pixels. Existing
ray-intersections.js patch handling (intersectTerrainPatch,
gravityBodySphereRootMasked) is a precedent, not an automatic match for new tiles.

engine/render/static-surface-ray-domain.mjs now partitions a finite normalized
ray against an authored oriented box in QUERY coordinates. It returns inside
and before/after intervals explicitly, preserving boundary overlap for nearest
hit merging. Tangent contact does not discard any fallback range. Tiny nonzero
direction components are not classified as parallel by an arbitrary epsilon.
Four CPU tests cover finite clipping, rotated domains, tiny directions, tangent
contact and invalid inputs. This is JS F64 routing, not rounded GPU conservative
coverage, geometry authority or scalar-v4 equivalence. Every result explicitly
retains scalarReplacementCertified=false. It is not registered in ordinary
renderer dispatch and must not be used to skip scalar work yet.

Remaining integration gates: approved surface authority/approximation policy,
coarse/fine/actor/camera composition and replacement-patch ownership; conservative
GPU segment coverage; invalid/exhausted fallback; generation-matched primary,
Sun/reflection and collision consumers; and full-frame image/cost measurement.
The local mesh miss alone never certifies planet clearance. This map was checked
independently by the existing Codex reviewer; no GPU or production activation
was part of this milestone.
