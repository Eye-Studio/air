# Prepared Glass Hit Reuse

## Change

Glass preparation already calls `resolveSceneHit(exitRo, exitDir, 1.0)` and
copies that ray and its complete Hit into transmission leg0. Expansion used to
repeat the identical query when that hit was nonpositive. Production now calls
`continuationExpandPrepared(leg, legIndex == 0u)`. It suppresses ONLY the query
for this producer-certified leg. The generic value helper remains unchanged;
all other legs retain fallback re-resolution. No ABI, stage, quality or pass
ordering change. Nothing is generalized to arbitrary caller-supplied legs.

The original `<=0` predicate, `dist = resolved.t`, strict-negative skipAtm and
zero-initialized parents remain. Negative hits must replace even a positive
gravity-fallback pathDist; signed zero must not set skipAtm. Reuse requires the
same scene/uniform/material snapshot throughout each tile/view. It does not
repair existing arbitrary-view slot-wrapping or water miss-status limitations.

`assertPreparedTransmission` checks the exact post-query ray/result return and
complete leg-building loop. Codex Gauss source review verified actual producer
and host ordering, then found a guard gap: an additional legRo overwrite after
the recognized leg0 block could slip through. Coordinator replaced substring
recognition with the complete loop contract and added late overwrite/pointer
mutation negatives. This still uses guarded source-text transforms, not typed
shader IR; that architectural debt remains. No final independent approval of
all runtime/platform gates is implied.

## Evidence

- Primary controlled370GPU cases PASS with original value and independent CPU
  color oracles. Includes strict flag/material thresholds, negative/zero hits,
  reflected water/TIR policies and an explicit resolve-call counter witness.
- Restoring redundant queries numerically FAILS case81 at999.0733vs0.07332.
  Omitting prepared hit publication FAILS case84 at0.073319994vs0.22790788.
- Another370cases PASS with shader-injected negative-zero Hits and bit-level
  parent distance/skipAtm checks. Missing distance assignment genuinely FAILS
  case84 at999.2279vs0.22790788. Expectations/tolerances unchanged.
- These are primary controlled geometry/policy fixtures, not actual selected
  water geometry, complete stage-record readback or arbitrary-view acceptance.
  Local tools/glass-prepared-resolve-fixture.mjs depends on primary unpublished
  native diagnostic WIP; excluded from scoped shared source publication.
- All21selectedPro modules NagaPASS. Actual selected glassExpand Vulkan617.42
  module53.055ms/pipeline6055.303ms PASS onRTX3060Ti, SHA256
  1929ea2f57f278ca5d24182aaf5566f795f90e50536dd2399d0bea23c1387a48.
  No cold-cache, Chrome, DX12, Metal or universal compile claim.
- Selected1125testsPASS/1skip/0fail, webbuildPASS. Three dedicated tests pass
  primary and selected root; thirteen primary affected tests pass. Historical
  base-store golden hashes unchanged after undoing ONLY the new call signature.
  Fixed an overly broad base-write assertion which mistook `==` for assignment;
  independent examples still detect ordinary/compound/nested writes.
- Default-Jolt app built14.34s. Actual hidden Orbit640x360/120warmup+120measured
  passed existing smoke gates: wholeGPU33.610752ms (prior34.557952),
  Glass25.718784ms (prior26.461184), Direct1.641472, Glossy3.160064.
  GPU p95 grew57.462784ms; single comparison is NOT robust FPS acceptance.
- Direct records exact. Scene2475HDR halfwords differ(maxraw2), post2817(maxraw188).
  DecodedPNG differs in60pixels, oneRGB step each, totalRGBdistance60. These are
  observations, not an approved tolerance or a proved cause. No image identity
  or native/browser feature-parity claim.

Measured app SHA256CA3F9F71A9B0E07D146B283D7A639F7C486C1A7234FDC2755A0B9B5FC34DEBC9.
Later source-contract hardening changed NO generated WGSL: all21hashes exactly
match the measured capture. No need to claim a new GPU run for that guard edit.

Evidence roots `.air-agents/glass-prepared-{production,certified}-20261016/`,
`glass-prepared-*-20261016*`, `orbit-glass-prepared-resolve-20261016/`.
tools/glass-prepared-resolve-candidate.mjs retains the isolated old-module
transform; tests verify exact reversal and producer mutation rejection.
No public deploy.10ms budget, actual glass record/cross-module agreement,
browser/M4/multi-view and original goal gates remain OPEN. Next use measured
glass-stage costs rather than assume this removes the whole26ms bottleneck.
