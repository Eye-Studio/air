# Indexed direct-light composition candidate

Shared `shaders/webgpu/ray-direct-transport-builder.js` derives
`directStageComposeStored(recordIndex)` from the unchanged value helper. It
reads individual fields rather than passing an816-byte continuation record
and materializing its parent array. ABI, mode precedence, terminal weights,
exit attenuation, final primary-water attenuation and arithmetic order stay
unchanged. No light/shadow/optical algorithm, sampling or settings changed.
The new `storedComposeWGSL` export keeps diagnostic buffer-name adaptation
separate from canonical value-oracle `helpersWGSL`.

Primary native calls the indexed helper for composition. Selected browser
already has a nonwater fast path; it is PRESERVED, with only its water call
changed. Do not overwrite selected with primary's older entry or infer equal
performance on both hosts. Native adoption of that newer fast path remains open.

Actual primary native Vulkan RTX3060Ti Orbit,640x360,120warmup+120measured,
whole-family timestamps, prior vs candidate medians:
- Whole GPU38.237184->34.202624ms (p9535.376128ms).
- Direct family approximately9.15->5.641216ms (p955.911552ms).
- Existing finite/environment/character/physics smoke gates pass. Still FAILS
  the10ms target; hidden blocking-readback smoke is not gameplay FPS.

Direct records exactly match. HDR213scene/256post half words differ, max raw
u16 distance2/6. Decoded640x360 PNG differs in one pixel/channel by1/255.
Baseline already has non-bitwise HDR variation; do not assert its cause or
widen tolerances. Local report `.air-agents/orbit-direct-stored-compose-20261016`.

`native/tools/direct-continuation-fixture.mjs --stored-compose --tiled`:
216 primary-source Vulkan cases PASS,18tiles/12240Bscratch, unchanged independent
CPU expectations and original direct GPU reference. Includes water branches,
TIR/IOR/distance and material thresholds. Omitted-lighting negative genuinely
FAILS case18 at0 vs0.31002. These controlled ports are not a rendered lake.
The added reverse-equivalence test covers every value-helper operation.

Primary12affected JS tests pass; default-Jolt native182PASS5ignored, zero
failed/filtered24.21s. Selected1117PASS1skip (1118total), webbuildPASS. Cursor
review180cfe8c timed out121.873s/no edits/final report; NO independent approval
and no automatic paid retry. This candidate is not a completed graphics gate.

Attempts to reuse legacy primary diagnostic ports for selected source failed:
old `surfaceId` ABI, then missing `waterUp` for the newer geometry. They are
fixture adaptation failures, not evidence of a working selected GPU path or
proof production is broken. No schema fields or expected values were fabricated
to force a pass. Proper selected-world/water adapter and image checks remain.

Native EXE SHA256FC309A051A2906929CD77DE17348F0EAA94D223FAFECCDF4A5D17B48621E49FF.
Local logs `direct-stored-compose-{build,gpu,negative,js-tests,native-tests,selected-tests,selected-build}-20261016`.
Repeat scene report passed120samples: GPU34.435072ms (p9535.521536),
direct5.644288ms. Clean scoped source349f9e13 export without primaryWIP passed
1106tests/1skip/zero fail (1107total) and webbuild. Existing optimized shared
WASM pkg was provided; this is not a fresh WASM build. Subsequent evidence
commit does not change renderer code. No independent approval is inferred.
Feature-branch
publication is candidate source, NOT deployment/acceptance. Normal native FPS,
independent review, selected WebGPU/water, M4/DX12 and all original game/world/
water/platform acceptance gates remain open. No public deploy.
