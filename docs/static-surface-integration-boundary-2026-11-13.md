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

## OFF GPU interval routing

shaders/webgpu/static-surface-domain.mjs reuses the existing f32 interval core.
It returns0UNKNOWN,1DISJOINT or2OVERLAP with outer possible and inner sufficient
intervals, clipped to the finite requested segment. A denominator interval that
straddles zero is never divided: the complete swept position is bounded instead.
Only whole-slab inclusion/exclusion can resolve that case; otherwise UNKNOWN.
Invalid/nonfinite/unsupported arithmetic also returns UNKNOWN. Outer/inner gap
bands still need fallback. Domain meaning is exact planes with uploaded F32
coefficients under the declared operation model, NOT original F64 tile coverage
or a scalar-v4 replacement permission. The module is not registered by default.

tools/static-surface-domain-gpu.mjs actually executes52cases on D3D12: axis
permutations, general rotation, boundary/near-boundary, finite truncation, tiny
direction and four invalid inputs. Final process terminal0/1172ms. Observed
12UNKNOWN/17DISJOINT/23OVERLAP; all resolved intervals enclose the independent
F64 reference for the uploaded coefficients, no device errors and three untouched
tail records. Four invalid inputs remain UNKNOWN. This is sampled agreement,
not a proof for every GPU, complete geographic coverage or a timing benchmark.
The first expanded harness attempt had a JS scope-placement mistake; corrected
before the final run, not a shader arithmetic change.

Archive docs/evidence/static-surface-domain-20261113/gpu.zip:4647B,
SHA256de13d54448661adb3d13eca35cb88d5c8a5be6d941243a9b09c5bec7b81f1437.
Evidence test authenticates the archive and current executed shader prefix,
replays every status/interval and verifies witnesses/tail. Independent reviewer
checked face ordering, strict disjoint inequality and complete boundary fallback.

## Derived domain connected to the prepared geometry

engine/render/static-mesh-domain.mjs builds zero-centered plane domains from
the final prepared F32 positions, not geographic coordinates guessed in shaders.
Basis coefficients are explicitly cast to F32; each projected vertex bound
includes8*binary64-epsilon*sum(abs(products)), then rounds the positive extent
outward to F32, with a1mm minimum extent. F32 products fit binary64 precision;
even minimum subnormal products (2^-298) are far above binary64 underflow.
The reserve exceeds the small binary64 accumulation error. Plane linearity and
triangle convexity extend vertex containment to geometric triangle interiors.
F32 basis vectors are not an exact orthonormal inverse and must not be used as
metric coordinates. Shader intersection predicates can still have additional
conservative-hit requirements beyond geometric triangles.

The atomic RHI owner derives this private snapshot before awaits and exposes
only its frozen descriptor. It always retains scalarReplacementCertified=false:
containing the triangles does not mean all scalar terrain in the volume exists
in those triangles. Geometry changes require a new owner/domain generation.

Actual linked-domain GPU capture adds67real geographic rays to the52controls:
119total,12UNKNOWN/20DISJOINT/87OVERLAP, no errors, process terminal0/1198ms.
All resolved intervals enclose the reference for actual uploaded coefficients.
This exercises the domain derived from the real289vertex tile, not only manually
authored boxes. Archive docs/evidence/static-mesh-domain-linked-20261113/gpu.zip,
SHA2560cf7a0750e28c635a5ccbfdd6559152d716a812f0c5e31e0fff21e39374a84ae.

Current owner requalification terminal1/734ms retains the failed raster2mm gate,
4225GPU hits and exactly the prior three raw payloads. New archive
docs/evidence/rebased-static-surface-20261113/domain.zip,
SHA256b8224154b51e77841c10a232e867f6b6696f6bd0515057b174d1e16d03d3994d.
The evidence tests check current owner/domain sources and exact output equality.
Ten focused tests pass. Ordinary scene activation, full-v4 authority, physics,
native GPU parity and full-frame cost are still open.
