# Local Visibility Loop Full RHI

## Protocol And Implementation

`tools/local-shadow-method-rhi-gpu.mjs` strictAIR_LOCAL_VISIBILITY_LOOP_RHI=1
requires same-RHI cost mode, excludes packed/root/profiling candidates and uses
selected published sourcec458166de. No runtime-method bank or experimental
IIFE is requested. Generic shader method branches still use the actual frame
uniform; only the two combined Direct/Specular local pipeline objects change.

`createLocalShadowMethodRhiPair` opt-inreuseEquivalentSource requires explicit
layouts and disallows descriptor/binding hooks. It shares identical candidate
code ONLY inside one original record. Four method buckets retain separate
source/diagnostic files with reusedFromMethod metadata, but only TWO candidate
pipelines are compiled. Default helper reports/behavior remain unchanged.

Actual94800triangle astronaut, two poses, two line lamps, floor textures and
QA mirror. One RHI/device/canvas/resource set, ABBAAB,40frames/state/cohort,
12warm+28steady =84steady/120inclusive samples per role and state. Capture all
48displayed frames and actual512x320rgba16float pre-tonemap output input.
HDR observer reads pro-output group1/binding5 after submit; it inserts no frame
pass, texture, shader or timed allocation. Temporary readbacks always destroyed.
This is not every intermediate buffer, all temporal phases or terrain coverage.

Existing steady median/P95 gates remain<=1.05 per state. The new stricter
inclusive checks retain all-frame median/P95, warm maximum, adjacent pair and
same-role cohort median spread<=1.05. Inclusive P95 uses conservative zero-based
index114/120, not nearest-rank113/120; convention is retained, not changed after
inspection to seek acceptance. Neither convention rescues the failed states.

## Actual Result

First owned setup5068 failed before pipeline compilation: selected source has
no experimental local-shadow-method.js. This failure is retained, not counted
as a GPU compile failure. The isolated loop mode now omits that dependency and
reports method banks as not-applicable rather than fabricating their status.

Corrected owner17580/session15852 TERMINAL0/29.912s, no GPUerrors/warnings.
All48RGBA AND48HDR captures are exact;107969actor and135401shadow witness
pixels differ in the independent actor/shadow-off controls.168resources released,
zero livebudget; no recurring timed buffer/texture/externalimage allocations.

Qualification FAILS. All steady medians pass; four states fail original steady
or stricter inclusive gates:

| Method/Pose | Failed Gates |
| --- | --- |
| 0/1 | Steady P95 2.424832->2.621440ms (+8.11%) |
| 2/0 | Inclusive P95 +10.53%; warm maximum +12.28% |
| 2/1 | Inclusive P95 +8.93%; warm maximum +7.94% |
| 2.5/0 | Steady P95 +6.78%; inclusive P95 +5.17%; warm maximum +10.91% |

Offline Popper review localizes0/1 cohort5/frame39 to unchanged post-pass-0
at0.196608ms with normal Direct/Specular values. Other peaks include changed
Direct/Specular aggregate passes:2/0 c5f7,2/1 c1f8,2.5/0 c2f7 and c5f31.
Those passes also contain unchanged substages: this is not causal attribution
to the local shader, nor proof that external noise caused the failures.

Candidate remains OFF. No unchanged rerun, gate relaxation or deployment.
Next distinguish local substage execution from unchanged transport/queue work;
the original user-reported Rocket/planet FPS and NVIDIA startup remain OPEN.
Lab cost at2.4..4.1ms is not the reported ordinary planet3FPS reproduction.

## Retained Evidence

Archive `docs/evidence/local-visibility-loop-rhi-20261112`,13794678bytes,
SHA256 `d088f6151da5fef4bbe68d54a70c1ad2903803eae780a11fd7d8743231cf2920`.
Includes failed setup, full corrected run, actual shaders, HDR/RGBA, timings,
helper/driver snapshots and authenticated selected renderer sources.
`tools/local-visibility-loop-rhi-evidence.mjs` reuses unchanged original-frame
validation and adds exact transformed-source/reuse/HDR/inclusive checks.
It exits1 for failed cost qualification even though GPU execution exited0.
Tests preserve rejection and reject independently repinned rawHDR/display/source
mutations. Shared helper defaults are tested independently of the opt-in reuse.
28focused tests PASS, including finiteHDR, stale-frame/subresource readback,
resource cleanup, source reuse and early exclusive-flag rejection controls.
This closes real-actor image equivalence for this frozen dry Lab only, not broad
browser/native/terrain/water/cold-start or the full project goal.
