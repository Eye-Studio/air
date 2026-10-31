# Current-View Aerial Cost Admission

## Delta And Scope

Previous goal turn changed compiler priority and verified menu retirement; it did
not fix Earth frame cost. This successor addresses the OPEN cost-aware admission
gate of `aerial-field-2026-10-30.md`, not the CLOSED masked-quad/header/LUT trials.
Old measured dense-field ground gain12-13% is prior evidence, NOT a new speedup
measurement. Universal admission failed in space and stays rejected.

The existing dense producer/resolve math and GPU owner are reused unchanged from
donor d2145d7c. New code decides whether those passes should execute for the
current camera. No scene-name condition and no atmosphere/terrain/photo removal.

## Implementation

- `engine/render/aerial-field-policy.mjs`: pure strict boolean/finite-number
  admission. Requires prepared/enabled, clear dry atmosphere, body radius>.5m,
  and0<=current camera height<max(100000*thicknessScale,.1m). Inputs are current
  frame/view data, not previous-frame visibility. Header-constant drift is tested.
- `rhi/webgpu.js` supplies CPU view.cameraHeight and current world/atmosphere
  flags. Field toggles invalidate exposure; browser QA toggles reset accumulation.
- `rhi/webgpu-pro-pipelines.js` prepares full-source/clear-bank-only field stages.
  Overview source cannot prepare/admit them; fine/point demand is never dropped.
  Field stages are excluded from cloud catch-up. Actual clouds retain canonical
  atmosphere. Source/layout ABI and ordinary default shader graph stay unchanged.
- Field preparation uses BACKGROUND admission and does not retain itself as
  foreground: it cannot steal the slot before complete active-image families or
  deadlock waiting on its own preparation. Started jobs drain on stop.
- `rhi/webgpu-frame-targets.js` allocates the owner only for an admitted view and
  replaces atmosphere with producer->resolve exactly once. Rejected views run
  the original atmosphere pass, not both paths. Each eye resolves before reuse.
- Opt-in loopback precision/profile/aerialField=1 controls only. Enabled means
  eligible-view selection, not a claim that the field is currently dispatched.
  Default OFF. No new native runtime scheduling/feature parity is claimed.

The shell gate is COST admission only. It does not predict eligible quad coverage,
bound radiance error, or prove that inside-atmosphere sky-heavy views are faster.
Depth/normal quad agreement is NOT a visibility or HDR error bound. No temporal
field reuse is introduced; invalid quads still use canonical integration.

## Verification

Research full2983PASS/1skip/0FAIL before the final background-priority refinement;
32 affected queue/host/QA tests pass afterward. Clean03116ae1a100b1688c6d52103b89e5cb50c8b75e
has2204 nonasset source blobs verified, including only scoped app/module/index
hooks rather than unrelated research camera/point-summary code. Clean final
2659PASS/1skip/0FAIL,58.941s, actual Naga supplied (72 field profile modules in
builder suite). Independent Codex review found no concrete port/cohort/layout/
alias bug; source-only review, not GPU acceptance. Code pushed to
codex/aerial-cost-policy-candidate-20261031.

Separate trusted HTTPS GPU gate `/tests/aerial-policy-v1/index.html` uses actual
production field/atmosphere modules and owner, current shared policy, synthetic
primary geometry and DISABLED terrain/water packets. No whole-game cost claim.
Four staged input hashes: `.air-agents/aerial-policy-stage-v1.json`.

Actual seven cases PASS/errors[]: initial5998km space view ran canonical only,
zero field passes/zero field allocations/exact output. Ground admitted two field
passes; deliberate poisoned producer changed2736 components (max2.879028), so
the control discriminates actual execution. Shell exit100km ignored stale poison
and ran canonical-only/exact output; moved camera350m/Sun sunset reentry repaired
the field/exact F16 output in this synthetic case. Thin-shell exit and below-datum
views also ran canonical-only/exact output. Independent selected-output poison
would expose an omitted pass instead of accepting a previous frame's result.

Evidence in `docs/evidence/planet-regression-isolation-2026-10-30/`:
aerial-policy-v1-pass.png, report.json/status.txt, console.json. Diagnostic device
destroyed in finally; existing Chrome3/replayTab returned to prior game MENU,
no GPU scene/compiler. This does NOT repeat the old unchanged numeric trial:
new shell transitions, first exterior allocation, stale-field rejection and
current-view policy/dispatch are exercised.

## Remaining Gates

Clean web build passed124.7s, app.81fda58083.js/character.9a8aa5178b.js, revision03116
explicit/dirtyfalse. Clean offline native cargo check passed7.92s/52warnings;
not native field execution. Code staged at separate QA route with immutable
versioned receipt `.air-agents/relief-cohorts-stage-03116ae1a100b1688c6d52103b89e5cb50c8b75e.json`.
Ordinary root build-info/assets/public route unchanged.

Completed current-cohort matched ground profile in the SAME existing tab:
`/ground/relief-cohorts-runtime.html?scene=earth&qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuBurst=1&gpuBurstStart=manual&aerialField=1`.
Actual terrain status active/relief35/12|terrain/16/2880/1072, same input key as
the earlier fixed field trial but new host cohort/policy. Canonical and field
pipelines reached ready. Field producer/resolve preparation took10.557/10.631s.
This precision profile intentionally has no ordinary progressive/lazy startup;
its reflection readiness491646.8ms is NOT an ordinary startup measurement.

### Current-Cohort Ground Cost

Each mode submitted240 GPU frames, retaining120 timestamp samples. Same03116
source, fixed daylight24.09.2026 12:00, camera height348.3m and terrain input.
DOM canvas1577x1119, pixelScale2, upscaler enabled; canvas size is the presentation
size, not a claim of full-resolution internal transport. All reports have zero
foreground skips/throttling/background skips/upload-busy and no query truncation.
No generated frames; scoped GPU errors remained empty.

| Mode | Whole GPU Median | Whole GPU p95 | Atmosphere Median |
| --- | --- | --- | --- |
| OFF baseline |46.792704ms|48.234496ms|9.895936ms canonical|
| ON eligible |42.270720ms|43.843584ms|1.966080ms producer +3.473408ms resolve|
| OFF reverse |47.251456ms|48.709632ms|10.092544ms canonical|

Whole-encoder reduction9.66..10.54%, including both field passes and transitions.
Pass medians are not paired sums. ON has120 samples for each field pass and no
canonical atmosphere pass. Other pass groups remain similar; Specular is still
20.38..20.58ms and dominant. This is GPU cost, NOT measured foreground game FPS.

Thirty finite clock samples per mode include ramp/idle states: OFF1 P0/P3,
ON and OFF2 P0/P5; clocks were not locked or synchronized to individual frames.
Keep that qualification despite the reverse-baseline confirmation.

Evidence prefix in the directory above: aerial-policy-ground-{off1,on,off2}
-report.json, .jpg, -clocks.csv; aerial-policy-ground-analysis.json summarizes
the checked counters and display comparison. Screenshots are original JPEG
bytes, not lossless images. ROI x0/y310/w847/h777 excludes diagnostic panels:
ON versus OFF1 max5/255, mean0.000479/255 over1974357 RGB components;617 differ.
OFF2 versus OFF1 is exact. This display comparison does NOT bound HDR error,
cloud/volume shadow error, or establish moving/ordinary/stereo artistic quality.

After the trials, menu exit retired the RHI from1600379.8 to1600440.5ms
(60.7ms),1753 real frames total/errors[]. Settings were closed and the complete
scene menu observed; no live scene/compiler remains. Retired JSON/JPEG evidence
uses aerial-policy-ground-retired.*. FBX loader warns about unsupported
SpecularFactor and additional skin weights; those are not GPU validation errors.

Current-cohort matched sky-heavy/shell/space
whole-encoder cost, moving camera/Sun HDR/art/stereo/ordinary game acceptance and
production promotion remain open. Do not enable by default or claim FPS fixed
from the prior gain, this synthetic output equality or host tests. Keep original
full engine/game/world/platform goal active.
