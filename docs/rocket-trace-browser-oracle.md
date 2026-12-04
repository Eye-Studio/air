# Rocket trace pair browser oracle (loopback seam)

Status: **minimal testable seam** (2026-12-04). Not live acceptance, not HDR,
not whole-frame GPU qualification.

## Purpose

Same-frame, production-input **baseline vs actor-coordinate-qa** trace G-buffer
witness on loopback Rocket after schema-4 `point-pair-v3-v4` clear bank is ready.
Stratified hit0 depth (word 3) and hit2 flags (word 2) only; final HDR/post excluded.

## Opt-in

`scene=rocket&rocketTracePairOracle=1` on localhost / 127.0.0.1 / ::1, with the
same dry Rocket constraints as other relief QA routes (no water, clouds,
cooperative atmosphere, stereo, compare). **Capture-only:** does not require
`framePerf=1`; when active, RHI refuses frame GPU timestamp profiling even if
`framePerf` is present (benchmark timing remains a separate loopback mode).
Independent of boot arm `rocketTraceActorCoordinateQA=0|1` (oracle compiles
**both** trace variants).

## Capture contract

1. **Compiler:** `prepareRocketTracePairOracle()` serializes two leaf compiles on the
   ready clear `point-pair-v3-v4` bank only:
   `trace__pair-oracle-baseline` and `trace__pair-oracle-qa`. Active bank
   `pipelines.trace` is not replaced.
2. **Admission:** `admitRocketTracePairOracleCapture()` in
   `rhi/webgpu-frame-targets.js` (wired from `drawView`): first view whose
   width/height match `targets.state` target dimensions, `view.x`/`view.y` and
   `eyeOffsetX` are zero, pair-oracle runtime pipelines are ready, relief
   `current === point-pair-v3-v4` and `state === ready`, oracle `idle`.
3. **Encode (same command buffer):** After the ordinary **trace** pass completes,
   dual isolated scratch primary layouts dispatch baseline then QA; stratified
   1×1 `copyTextureToBuffer` rows (256 B stride) for hit0 (`rgba32float`) and hit2
   (`rgba16float`) into one **128 KiB** GPU staging buffer (payload JSON is
   separate, ≤64 KiB) **before** `encoder.finish()`. Production gbuffer textures
   are not rebound. Hit2 flags use **binary16 word 2** (bytes 4–5 of the texel), not
   float32 at word 2; terrain witness requires the known gravity material flag bit.
4. **Publish:** `submitted()` awaits `queue.onSubmittedWorkDone()` then `mapAsync`;
   no pre-submit map. Reject poison, all-zero, and miss witnesses fail-closed.
   Report `air-rocket-trace-pair-oracle-capture/v1` includes `stats.terrainHits`,
   `stats.depthFlagDrift`, `pairwiseParity`, `liveTraceAccepted: false`.
5. **Budget:** 16×8 = **128** stratified samples (not full-frame, not HDR);
   ≤128 KiB staging, ≤64 KiB JSON; abort/close settles promises and destroys
   scratch without unhandled rejections.

## Evidence already on record (timing only)

2026-12-04 A/B/A2 loopback boot arms: Trace medians 16.68 / 15.40 / 16.65 ms;
whole-frame GPU not accepted as promotion. This seam does not replay those timers.

## Open runtime gates

- No authenticated 1097×570 byte oracle vs Dawn pad harness in this delivery.
- Scene geometry parity (character/spheres/terrain arrays) not proven here.
- CPU relief moat oracle and ordinary Rocket FPS/image gates remain open.
- Coordinator integration test: browser capture vs `tools/rocket-pair-trace-ab.mjs`.

## Node verification

`node --test tests/rocket-pair-trace-ab.test.mjs`