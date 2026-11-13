# Owned scene texture history identity

Tracked RHI history keys now include `sceneTextures.getResourceIdentity()` in
SCN3 (56-byte scene prefix: SCN2 target data plus texture generation at48).
Standalone SCN1 and target-only SCN2 callers remain compatible. Scene/target/
texture key providers are constructed inside RHI, not substituted by callers.

Initial ground/night/lab/character textures and sampler are immutable under the
scene-texture API after construction. Dynamic surface imagery is its mutation
path. The existing imagery generation advances before every update attempt;
no pixel hashing/comparison is added. Resource identity is stable/frozen between
updates, unavailable during any pending mip work or after failure/disposal.
Only a latest successful update/clear restores validity, and only once all
superseded writers settle. Counter exhaustion refuses mutation before overflow.
Legacy partial-sample clear behavior is preserved.

Provider isReady plus prepared owner isSceneContentReady lets RHI select the
canonical pass while resources are unavailable, before packing or opening a
submission scope. Owner-brand verification still occurs first. Failure remains
fail-closed for direct fingerprint packing. No gameplay settings/default change.

This is conservative ownership versioning, NOT proof that every imagery/albedo
change affects the cached integral. Shader dependency closure may later permit
more selective invalidation. Arbitrary direct queue writes through exposed raw
textures and external primary/raster assets remain outside the admitted owner.
No new GPU run, complete frame cost, browser FPS, native or production acceptance.
Old SCN2 GPU archives do not qualify the new SCN3 runtime path.

25 focused host tests pass across scene-texture-identity, scene-content-history-key,
solar-history-rhi-submission, atmosphere-solar-history-dispatch and canonical
primary admission. Real texture owner with fake GPU covers mip wait/failure,
overlapping writers, clear, invalid input, disposal and immutable identity;
actual extracted RHI methods cover branded readiness fallback. Independent
Codex worker implemented owner/tests; coordinator integrated keys/fallback and
preserved legacy semantics; final scoped review found no concrete defect.

Sources: rhi/webgpu-textures.js, rhi/atmosphere-solar-history-dispatch.mjs,
rhi/webgpu-pro-pipelines.js and rhi/webgpu.js. Next actual SCN3 full-frame run,
balanced costs including CPU tracking, then ordinary-host admission.
