# Runtime Terrain Source And Publication Cohort

## Source Adapter

`rhi/runtime-terrain-mesh-source.mjs:createRuntimeTerrainMeshSource` consumes a
single actual runtime patch's regular mesh/grid/frame, not a separate invented
surface. It verifies dimensions, exact XZ lattice including integer offsets,
canonical acb/bcd indices and right-handed orthonormal basis, then owns height
and frame snapshots. Boundary-locked visual LOD topology stays out of physics
and regular-grid DDA data. Only supported square dyadic patches are admitted;
there is no silent extrapolation/collection/global-sphere mesh implementation.

The actual geographic runtime has f64 heights. Initial strict-f32 admission
failed the real source test; it was NOT evidence of a broken provider or shader.
The adapter now measures f64-to-f32 height conversion and rejects error above
an explicit default1e-4m budget (zero requests strict exactness). Conversion error
is added conservatively to every LOD and packed source-position certificate.
Original f64 physics arrays remain unchanged. This position bound does not prove
normals, radial DEM equivalence or full GPU hit ownership.

`rhi/terrain-source-publication.mjs` connects snapshots/LOD packing to the
resident mesh owner. Cache key is runtime patch identity/revision/LOD plus the
snapshot's stable frame origin. The callback's camera renderOrigin is deliberately
NOT a mesh origin: ordinary app.js rebases that value to the camera every frame.
Camera movement therefore neither re-reads mutable source arrays nor repacks/
uploads geometry. Same-object source modifications require a new revision.
Only active/prepared snapshots are retained by this bridge; it owns the supplied
mesh owner but not a physics world/device. Retained closed transaction handles
can of course keep CPU snapshot closures alive; discard them after finalization.

## Ordinary Host Safepoint

`env/browser/terrain-stream.js:publish` has an optional synchronous prepareRender
transaction callback. After current coverage/GPU-packet validation, it prepares
rendering and physics, commits physics then rendering then host state, and only
then consumes the source token. On a failed render/host publication it attempts
both render and physics rollback and restores host state. A partially throwing
physics commit also gets a rollback attempt. Disposal finalizes both adapters.

Malformed transactions, declared async methods and promise-returning methods
are rejected/reported. Adapters MUST be synchronous; the host cannot cancel
arbitrary side effects scheduled by a contract-violating custom implementation.
Once source consumption succeeds, a finalization failure cannot honestly undo
publication: publish remains true, published count advances, cleanupFailures /
cleanupError and error report the failure. No retry of the consumed candidate.
The omitted-callback path creates no resident mesh or new preparation work.

## Evidence

Extended `tests/global-terrain-publication.test.mjs` uses the actual decoded
global DEM, ordinary regional stream and real Jolt WASM adapter for20 source
publications over6km, with body center at +/-1e12m. Rendering allocations here
are MOCKS, not WebGPU. It checks the same published source identity in Jolt and
mesh owner, stable origin, sampled packed triangle centroids against runtime
queryWorld, and existing contact/dormant-body invariants.21 uploads including
initial source; maximum sampled surface difference0.000174165911m (<1mm gate),
maximum measured height conversion1.473389072e-8m. Tracked receipt binds eight
source files by normalized-LF SHA; it explicitly rejects GPU/FPS acceptance.

Authored/geographic source snapshot tests, cache/revision/LOD/rollback/lease
tests and publication fault injection cover this boundary. Independent Codex
worker implemented the source adapter and reviewed coordinator integration;
async-method/finalization findings were fixed with regressions. Worker closed.
21 focused source/cohort/Jolt tests PASS plus retained receipt test PASS. Full
Node suite3699PASS24skip0fail70.307s (receipt added afterwards and tested alone).
Pro-pass assembly check PASS; this is NOT shader compilation or GPU execution.

## Still Open

The game does NOT yet install this callback or replace its terrain consumer.
No ordinary render pass/bindings/frame leases/world competing hits/bodyDistance/
materials are connected here. Fine-relief source-generation publication uses
its separate existing cohort and still needs integration; collections/native/
Metal/VR/default/browser-image/FPS/startup acceptance remain open. No deployment,
new flags, shader variants or app settings. The previous narrow browser GPU
resource-owner gate is separate evidence, not current real-Jolt GPU parity.
