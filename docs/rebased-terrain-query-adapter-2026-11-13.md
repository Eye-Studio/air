# F64 mesh to local BVH adapter

## Prepared meshes successor

The adapter now also returns `meshes`: frozen envelopes containing caller-owned
prepared F32 positions/normals and copied UV/index arrays. Rebuilding the query
packet from those meshes reproduces its geometry exactly at publication time.
Editing either snapshot does NOT refit the other: a real owner must rebuild and
publish both together. This does not prove raster projection/shading parity.

Actual successor GPU run10612 exited0 in593.238ms, same six-ray outcomes below.
Its archive includes the prepared arrays and source pins; tests reconstruct the
query packet from those exact arrays. Archive
docs/evidence/rebased-mesh-query-v2-20261113/gpu.zip:55613B,
SHA256a44ab5925e6d9d3f6ce213f862eb7faaad9b3d714cc9cb9f14c9a73459ac87af.
The original receipt below remains historical; current-source checks use v2.

Existing engine/terrain/height-grid.js already creates LOCAL tangent F64 mesh
positions; do not build a second geographic sampler. Existing static-mesh-query
packet/pass already provide standalone triangle BVH queries. The new
engine/render/rebased-static-mesh-query.mjs connects explicitly supplied local
F64 meshes and frame metadata to that unchanged packet format.

It subtracts anchor-queryOrigin in F64 BEFORE adding rotated local offsets and
casting to F32. Basis columns must be finite, orthonormal and right-handed.
UVs are mandatory; no photographic mapping is invented. Shape/index/material,
combined131072triangle/64mesh budgets and coordinate domain are checked before
transformed output arrays. Shared buffers and sparse frame arrays reject.
Frame metadata is deeply frozen; final packet arrays are independent snapshots.
Caller owns them. Default maximum coordinate magnitude65536m is a domain cap,
not a universal millimetre-accuracy guarantee.

maxObservedComponentRoundingMeters measures only the final F32 cast against
the adapter's F64 calculation. It excludes prior source quantization, F64
arithmetic, GPU errors, BVH padding and the difference between triangles and
the canonical scalar field. Rays must use the returned queryOrigin/orientation;
no per-view source publication, GPU lifetime or physics integration is added.

## Actual GPU acceptance of this adapter only

Optional `rebased` variant of tools/static-mesh-query-gpu.mjs dispatches ONLY
the new six-ray fixture, not the existing full-forest cohort. A rotated plane
at4.0125local metres has a1e12m anchor. Independent authored distances and the
existing no-BVH brute-force oracle are checked. New shader source is not added.

Owned final child19652 exited0 in566.599ms, deadlineExpired=false, no killError.
Nearest and any-hit each produce2hits/3misses/1invalid; one-node-budget mode
produces2explicitexhausted/3misses/1invalid. No exhausted query becomes a clear
certificate. Maximum observed nearest-distance difference from the F32-input
brute-force oracle is5.96046448e-8m. Material/UV/normal/facing checks and untouched
tail canaries pass, errors=[]. Pipeline+upload36.065ms is this tiny fixture's
API operation, NOT cold startup, scene latency or an FPS comparison.

The first two local smoke runs exposed inherited report wording/counter names
that implied a forest/offscreen witness. Those metadata labels were corrected
before this final retained run. They did not change shader math or geometry.
Archive docs/evidence/rebased-mesh-query-20261113/gpu.zip:54620B,
SHA2560283ca3a91e068b8fb712a871aed2620c4f21b96ef8c570f2be559d6bc11140c.
Raw outputs and every source/artifact pin are replayed by the evidence tests.

## Not a terrain optimization yet

This prepares an ALTERNATIVE triangle representation. It is NOT an empty-space
certificate for current additive-v4 relief and cannot bypass replacement-patch
masking/DDA. Ordinary renderer and scalar terrain remain unchanged. Next requires
a source-owned tile mesh/error/coverage policy, identical visible/query/physics
surface ownership and actual full-frame image/cost comparison. No native runtime,
full planet, photographic UV, world streaming, scene FPS or deployment acceptance.
