# RHI scene-content subkey integration

Opt-in RHI createAtmosphereSolarHistoryPass({trackSceneContent:true}) creates
the content-key provider from its own scene-buffer owner, not caller bytes.
Caller sceneContent substitution rejects. The packed24B version/owner/generation
prefix precedes caller asset/world identity and actual or source-projected
uniforms under the existing immutable shader-bank guard. Owner IDs distinguish
separate key providers; byte copies prevent later caller mutation changing a key.
Missing/unready content identity refuses packing rather than reusing stale data.

Prepared owner tracksSceneContent is read-only. Tracked drawView refuses known
untracked primary surface lists/custom encoders, pending raster character/rigid
work and enabled GPU refit. Existing dry/cloudless/mono/exclusive atmosphere,
submission/validation/fence/commit/discard contracts remain unchanged. Default
trackSceneContent=false retains the legacy QA contract; no user setting changed.

Twenty-three focused tests pass across scene-content-history-key, content
identity, atmosphere history dispatch and cycle resource lifecycle. The actual
scene-buffer implementation feeds a12phase CPU lifecycle test: identical uploads
reach reuse; changed packed geometry and failed writes force reset/unavailable.
Tests also inspect actual RHI construction/draw methods, every known exclusion,
source-bank switching, projected uniform dependencies and read-only policy.
Independent Popper review found no concrete scoped integration defect.

Persistent opt-in: tracking starts when a tracked history pass is requested,
even if later pipeline preparation fails. It stays enabled until scene-buffer
disposal and its configured byte budget cannot then change. CPU snapshot/compare
cost is now CPU-profiled in scene-content-cost-2026-11-14.md, but complete frame
cost is not qualified; do not enable automatically or market this as free caching.

Not full production identity/acceptance: asset textures, arbitrary direct queue
writes, other external producers and exact current-scene depth ownership still
require admission. The existing caller key remains responsible for untracked
world/asset inputs, not overridden by this subkey. No new GPU image/performance
run, moving-camera reuse, native parity or startup acceptance. Historic frozen
source receipts are unchanged and cannot qualify this new opt-in path. Next a
bounded real-GPU mutation/reset test and full scene resource coverage before
production activation; ordinary Rocket/Earth FPS remains open. The subsequent
synthetic-depth GPU mutation control is documented in solar-content-mutation-2026-11-14.md;
it is not full-RHI mutation acceptance. The independent admission audit and
next ownership gates are in solar-history-integration-gates-2026-11-14.md.
