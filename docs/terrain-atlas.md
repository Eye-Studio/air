# Regional Terrain Atlas

This is the shared multi-patch data/geometry path, not accepted whole-planet
streaming. Browser Earth now drives lattice-residency and publishes a welded
collection to Jolt and the identical member set to the GPU atlas. Interactive
image/frame-time acceptance and native residency remain OPEN.

## Browser Residency, 2026-10-02

Shared lattice-residency keeps a3x3 neighborhood around the player plus all
occupied sphere/box projected footprints, at most16 published chunks. Fixed
initial frame,512m chunk stride,256m half-extent and8m spacing; no independently
rotated tangent meshes. Box footprint interiors are retained, not just vertices.
Actual unsettled mesher slots are bounded to one despite advisory cancellation.
Ready collections do not mutate active physics/render membership until the
synchronous Jolt stage/commit/publication/consume/finalize safepoint succeeds.
Available geometry is bounded by old active plus current desired sets (<=32),
and obsolete unoccupied cached members are removed on request/publication.
Steady membership requests do not rebuild the aggregate mesh.

Missing/invalid assets retain the old collider. Failed keys are latched rather
than retried per frame; the visible terrain retry button explicitly retries or
reinitializes a failed manifest load. Regional/budget failures are observable.
Earth sweeps projected sphere extents through resident rectangle unions before
accepting the post-step horizontal endpoint, including disconnected gaps and
large footprints. Ordinary within-one-chunk motion has a fast convex-coverage
path. Blocked endpoints recheck exact sphere clearance against finite resident
triangles: face optimum only inside the face, analytic clipped edge maxima,
at most32768nearby triangles. Vertical radius alone penetrates slopes; infinite
support planes incorrectly lift actors over ridges. Slope/ridge/trough tests
cover both regressions. Upward motion is preserved, underground rollback is
prevented. This guard also runs if stream
initialization failed. HUD exposes chunk counts/errors/boundary waits.
This is an explicit temporary residency boundary, NOT unbounded planet support.
Native does not yet execute this planner/guard, and camera-driven detail is not
added by player-centered residency.

Actual browser-host/permanent SHA DEM/Jolt test grows to nine chunks, preserves
player/prop/static IDs and rebuild counts, defers a pending rebase, rolls back
a failed collection publication while retaining old contacts, and supports the
player at255.8/256/256.2/270m across the real geographic seam. Shared scheduler
tests cover cancellation, retention, failure/retry, budgets and swept gaps.
Current full451JS tests and native release/Naga check pass. Independent final
review reports no concrete P1/P2, with200additional numerical sphere-clearance
samples and17focused tests. HTTPS returns200, bundle app.d4bdd30ace.js,
with explicitly supplied PEM CA; DER bytes are not a Node ca PEM input.
Chrome existing tab still shows a privacy warning, so no new image/FPS acceptance.

## Geometry And Ownership

Height-grid sync/async use one generator. Optional lattice input contains the
reference geographic frame/anchor height and explicit east/south offsets. The
output origin shifts laterally; it is not a new geographic tangent anchor.
Sample latitude/longitude in a body-relative zero-center frame, not after adding
and subtracting an astronomical world center. This keeps nonlinear DEM binary
identical under1e12translations without weakening the16iteration/1e-8height guard.
Legacy non-lattice arithmetic remains unchanged and has a binary regression.

EngineTerrainPatchCollection creates up to16 disjoint equal-resolution chunks
on that same regional lattice, bounded to4096local meters/262144input vertices.
Explicit offsets are never recovered from rounded world origins. Overlapping
footprint ownership, non-aligned grids, incompatible body/datum/basis and shared
node height differences above1e-7 reject. Array types, exact regular topology,
finite XYZ and finite unit normals validate before aggregate mesh allocation.
Shared border vertices weld into one mesh for actual Jolt contact continuity.

RuntimePatch now exposes intersectLocalRay through the SAME DDA as intersectRay.
World rays validate world direction before rotating; local rays validate local
direction. Collection ray queries convert once through the reference frame, then
subtract explicit chunk offsets. Results return collection localPoint and a
separately named patchLocalPoint. No per-chunk world-origin round trip.
At a finite footprint's outer corners, absolute f64 reconstruction at1e12 may
put an intended boundary point one ULP outside. Explicit local-ray coordinates
remain available; do not pretend absolute xyz carries infinite precision.

## GPU ABI

Binding16 capacity remains288358floats/~1.1MiB. Single patch stays bit-identical
v1 (32float header+heights). For2..16 patches packCollection emits v2:
directory32floats: version0=2, enabled1=1, count2, usedFloatCount3,
payload offsets8..23. Each sequential payload is a complete oldv1 packet.
All members must share body/datum; budget checks precede output allocation.
Scene terrainPatches optionally selects the atlas in browser RHI. Membership or
revision changes upload all heights once; stable frames write only128bytes per
patch at each payload offset. Switching single/atlas forces a full payload write,
otherwise an old cache could overwrite a directory but leave incompatible data.
Native production shaders consume both versions, but native scene/CPU upload
does NOT yet emit multi-patch residency.

WGSL helpers carry explicit base indices, never mutable global patch pointers.
Directory/count/integer/used-payload validation uses actual arrayLength plus the
capacity bound. Aggregate rays select nearest triangle; base sphere masks use
any covering positive-hemisphere patch. Producers must enforce non-overlapping
ownership, not rely on nearest-of-overlapping surfaces as a seam policy.
Terrain AABB and barycentric guards use local f32 resolution. A fixed1e-9
barycentric tolerance caused holes when cell selection and edges rounded on
opposite sides of grid nodes; fixed1um AABB padding also missed oblique seams.
These guards are precision-aware, not an arbitrary blanket ray-origin bias.

## Executed Evidence

- Actual Jolt WASM: player supported at x15.9/16/16.1 across welded synthetic
  chunks; remote prop/static box retained; body IDs/rebuild counts unchanged
  after terrain-only staged growth. Not a native multi-patch solver proof.
- Real Vulkan/RTX3060Ti/NVIDIA617.14: terrain-atlas-probe executed1352 readback
  cases from production terrain WGSL, true spawn DEM plus an explicitly rotated
  longitude37 diagnostic, ordinary/1e12 origins, grid nodes,129 seam rays per
  valid case and corrupt directory rejection. Distances within10mm of exact CPU
  triangles, finite unit normals and empty validation error scope. Rotation is
  NOT elevation/imagery provenance for a second actual geographic location.
- Native default-feature cargo check --release passes using scoped VS2022 CMake,
  libclang and include paths. Initial unconfigured debug check failed missing
  cmake on PATH; no security setting/install was changed. Naga validates shared
  generated WGSL; actual GPU probe separately creates and executes the pipeline.
- Node tests cover bounds, corruption, old binary behavior, seams and upload
  cache/single-atlas mode changes. Browser scene image/FPS remains unverified due
  the existing certificate warning. GPU probe cadence is not game FPS.

Reproduce fixture/probe with node native/tools/terrain-atlas-fixture.mjs, then
cargo run --offline --no-default-features --manifest-path native/Cargo.toml
--bin terrain-atlas-probe --target-dir <existing ignored target directory>
-- .air-agents/terrain-atlas-fixture.json.

## Remaining Gates

Next: interactive browser image/console/frame-time and walking acceptance,
native atlas/residency integration and camera detail without evicting actors.
The finite-collider escape now has a tested shared swept guard and browser source
wiring; this does not close the unexecuted interactive/native gate. Cross-region frames, LOD seams,
polar ETOPO decode, imagery, native residency and full planetary traversal remain
part of the original goal. Water and platform parity are not replaced by this.
