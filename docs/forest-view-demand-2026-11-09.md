# Forest Per-View Actor Demand

## Cause And Change

Source-reproduced scheduling mismatch, not a reproduced full-frame stutter fix:
`env/browser/presenter.js` previously set `rasterCharacterPending` from the
presence of a frame-level character packet before evaluating per-view culling.
`rhi/webgpu.js::drawView` therefore requested the preliminary Output even when
`composeViewCharacter` subsequently skipped that actor. Its existing rigid-only
`deferOutput` route could not activate for those views.

Presenter now resolves and caches one character draw for each actual view after
Compare-side settings/view ID assignment and before `rhi.drawView`. The exact
existing predicate remains: `state.rasterVisible === false` AND no projected
shadow with opacity > .001. Unknown visibility stays admitted. Null/missing
draw state remains no draw/no fake cull. Sun-off shadow gating is applied before
classification. Shadows-only demand remains admitted, even though the current
Pro character owner does not implement projected casting onto late rigid ground.

Only the view's existing `rasterCharacterPending` flag changes. Rigid demand,
world geometry, lighting, reflections/GI, atmosphere, optics and final output
stay enabled. No ray mask, prepass, shader/binding contract or RHI change.
The frame-level flag at beginFrame remains conservative; each view then publishes
its own actual demand. Stereo and Compare cannot inherit a prior eye's flag.

## Dependency And History Contract

Traced `env/browser/app.js::characterDraw.createForView` to
`engine/character/index.js::createViewDrawState` and
`engine/game/motion-history.js::createCharacterViewMotion`. Resolution uses the
supplied view/camera, pose/bounds, per-view history and frame fov/lighting gates.
It does NOT require `frame.proCharacterOutput` or outputs from `drawView`.
The latter can mutate frameAlpha/resetMotionBlur; these are not resolver inputs.

The cached draw is reused, not recreated after dispatch. Culled/presented
notifications remain AFTER drawView, at their former points; presented is still
after successful character draw, before rigid/finish. Motion history retains
its existing accepted-frame commit/reset ownership. A failing view follows the
existing abortFrame path; the presenter does not independently commit or erase
history. Skipped/no-scene/ray-character frames do not resolve raster state.
CPU prepare/encode/history counters retain their existing definitions.

## Evidence And Limits

`tests/presenter-view-demand.test.mjs` executes the production presenter and,
for history transitions, the production motion-history implementation. Covers
visible/culled/re-entry, exact resolve-once ordering, stereo/Compare mixed demand,
shadow-only and Sun-off, unknown visibility, generated/no-scene/ray-character
skips, original error preservation, abort failure aggregation and second-eye
failure. Existing presenter CPU-phase, rigid-layer, optical and raster-demand
tests are targeted regression checks; no full suite is required for this task.
Executed `node --test` for presenter-view-demand, presenter-cpu-phases,
presenter-rigid-layer, optical-presenter and character-raster-demand:
28 PASS, 0 fail (CPU/mock checks only).

No GPU run, image, speedup, public deployment or native acceptance. Expected
benefit is only the avoided preliminary Output for provably absent raster actors;
Direct/Specular/Atmosphere still execute. This is NOT the full forest stutter fix.
Coordinator gates: actual per-view output omission witness, unchanged final
image/depth/motion with actor re-entry and visor reflections, stereo/Compare and
optics transitions, console/device errors, matched whole-frame median/p95 and
producer-inclusive timings. Current public2ec performance remains unmeasured.

## Coordinator GPU Follow-Up

`tools/presenter-view-demand-gpu.mjs` executes actual before/after presenter,
the production target dispatcher, current RHI deferral expression and real
Pro Output shader with active HDR solar optics (peak6.84765625). Primary
transport is seeded, the opaque overwrite synthetic, and visible actor reads
are actual GPU copies of its SSR inputs, NOT an executed astronaut shader.
Final HDR/focus and visible SSR input copies match byte-for-byte. Actual Output
dispatches: culled2->1; visible and shadow-only2->2; mixed stereo/Compare4->3.
GPU/cleanup errors0, root AND selected runs pass. This proves the narrow output
omission/unchanged inputs, not whole-game speed, actor visual quality or native.

Retained archive `docs/evidence/forest-view-demand-20261109/gpu.zip`, SHA256
bddc9a479a93685b1c41d5c69fa1357a49e93841ca8dab8f918f990f081b0f4c.
`tests/forest-view-demand-evidence.test.mjs` authenticates all this fixture's
artifacts and recomputes byte equality, dispatch counts and live HDR witnesses.

## Forest Cost Isolation

New explicit `profile` mode of `tools/forest-cascade-gpu.mjs` measures ONE actual
map/rigid/grass/fog pass each at1280x720, not16repeats. Queue submissions precede
CPU image validation/readback processing, avoiding hundreds of milliseconds of
idle GPU between samples. Fifteen actual GPU controls pass; all87 binary inputs/
outputs match the earlier paced run. NVIDIA telemetry brackets the139ms dispatch
batch at1665MHz/P0. No power, driver or security setting was changed.

Warm near-map forest pass sum1.114112ms, local fog0.851968ms on this adapter.
Small zero timestamps remain explicitly quantized, not free. The measured sum
EXCLUDES primary ray transport, world late-atmosphere, actor and post; its span
also includes diagnostic copies/gaps. It is NOT a normal frame/FPS or M4 cost.
Do not attribute the user's stutter to these components alone or claim solved.

The compact archive retains raw timestamps, exact report/source/fixture and
telemetry, NOT the large720p image payloads. Its profile test recomputes timing
only; no independent visual requalification from that compact subset. Full raw
controls remain `.air-agents/forest-pass-profile-burst-720-20261109/` locally.
Existing published256x160 forest archive remains separate correctness evidence.

Source audit: standard forest ready plan still runs Trace/Direct/Specular/
Atmosphere before late raster. Those direct/specular values are replaced on
covered pixels, but actor SSR and neighbor gathers prevent a naive ray mask.
Path GI is also not transferred into late rigid materials. Static maps have no
animated actor caster. Next larger work is coherent early opaque/material and
reflection-input ownership, not blindly disabling enabled scene features.

Final checks: root full6130PASS/38skip/0fail plus the two new archive checks;
selected full3405PASS/40skip/0fail. Both real Output GPU runs pass and55 binary
controls match between root/selected. Assembly and cached offline Cargo pass
(0.55s,59existing warnings). No production shader or native host code changed.
Initial selected tests exposed its missing presenter error guard; the existing
root try/catch/optional `rhi.abortFrame` call was ported, preserving original
errors and aggregating cleanup failures. This does not add an absent older-RHI
abort implementation or prove device-fault recovery.
