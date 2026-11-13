# Atomic raster/query surface owner (not scene activation)

rhi/rebased-static-surface.mjs composes the existing rigid-primary and static
BVH owners. Input is one F64-local geometry configuration plus explicit borrowed
material resources and triangle WGSL. The existing rebased adapter creates both
snapshots before the first await; mutable caller arrays cannot split publication
during pipeline compilation. Private raster handles and packet are not exposed.

Both paths must finish preparation before the owner is returned. Failure rolls
back privately after a real queue fence. Borrowed textures/samplers remain caller
owned. beginFrame/encodeRaster/encodeQueries/afterSubmit/discard track one pending
encoder; no hidden submissions. Disposal refuses pending work, fences before
legacy raster destruction, attempts both owners independently and preserves
errors. Failed fences never authorize destruction; disposal may be retried.
Device-loss fallback consumes its rejection rather than leaking an unhandled
promise. Independent review found the two cleanup issues and they were fixed.

Four mock-device tests cover input mutation during async preparation, pending
encoder guards, compile rollback, delayed/failed fence/retry and invalid material
or draw admission. These are ownership checks, not GPU execution evidence.

## Actual GPU integration of the owner

tools/geographic-raster-gpu.mjs explicit fourth argument `paired` uses the new
owner for BOTH paths. Already prepared query-oriented coordinates are wrapped
as local F64 with identity axes and matching anchor/queryOrigin; this does not
invent geographic source detail or apply the original rotation twice.

Final actual D3D12 command terminal exit1/710ms because the existing raster2mm
gate remains false. All4225BVH rays hit, max63nodes and0.070mm CPU difference.
GPU query buffer and both raster-control hit buffers are byte-identical to
the earlier split-owner capture. The intentional1m displacement is still found
at every pixel. No runtime scene, scalar-v4 replacement, physical collision,
photographic UVs or performance improvement is claimed. The owner exists in
shared RHI source but is currently invoked only by QA, not browser/native games.

Archive docs/evidence/rebased-static-surface-20261113/final.zip:212113B,
SHA2560205c4113f1b0c01b4a96cda5c46386998b842255503cde5a25e3f26257fb26e.
Evidence test pins the archive, compares current owner source and all three raw
payload hashes to the split run, and retains accepted=false. Native GPU parity,
ordinary scene publication, conservative query bounds and full-frame cost remain
open. Physics must consume the same generation before collision parity is claimed.
