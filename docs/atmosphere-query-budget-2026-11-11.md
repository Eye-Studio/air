# Atmosphere Query Admission

This is an isolated, opt-in candidate, NOT a deployed FPS fix. Selected base is
5e5feb23b; candidate checkout `.air-agents/atmosphere-bounded-queries-20261111`.
The original goal remains active and incomplete.

## Method

`shaders/webgpu/ray-atmosphere-query-budget.js` retains the twelve spatial
extinction samples and actual terrain/body visibility for admitted expensive
queries. For finite primary segments near grazing Sun, it first evaluates an
unoccluded positive radiance upper estimate. Expensive visibility may be skipped
only when its entire potential contribution fits a conservative fixed-point
ledger. Skipped samples retain the unoccluded contribution, not zero light.
This bounds positive bias in real arithmetic; it is NOT exact visibility.

The requested budget is at most1e-4. A conditional F32 reserve and post-glow
gain reserve are subtracted; only one quarter of the remainder is spendable.
Charges use ceil plus one tick at2^-32; budget uses floor minus one tick.
An unoccluded prepass provides the radiance-dependent rounding reserve.
This is not a universal finite-precision error proof. Actual pre-storage
numeric tests and stored-HDR gates remain required and are distinct evidence.
Density, geometry, terrain bytes, direct surface shadows and sample count are
unchanged. Only abs(dot(Sun,cameraUp))<.1 selects the alternate finite integration.
Sky/secondary/indirect remain canonical. No new binding/pass. Default budget0
returns the exact original source. Native activation is not implemented.

## Executed Evidence

Numeric fixture owner9480,144cases, terminal0: finite F32 outputs, unchanged
extinction, error bound on this fixture, both skipped and retained queries;
an unbounded mutant fails. Initial owner2720 failed before dispatch on a missing
fixture function and remains failed. This is not a general rounding proof.

Actual fullRHI owner29100, terminal0/no deadline368.741645s, RTX3060Ti/D3D12.
Real Rocket geometry, v4 terrain/camera packet, terrain-relative1.7m camera,
analytic shadows3/Smart and ready reflections. Frozen exposure,512x320 render,
1024x640 presentation. Existing Chrome tabs untouched. No browser FPS claim.

QA `tools/helpers/atmosphere-budget-hdr.mjs` intercepts the actual atmosphere
boundary and compares canonical/candidate into private rgba16float outputs
with the SAME scene buffers, GBuffer, input light and command encoder. Existing
poison/map/fence ownership is reused; this is not an aerial-field approximation.
All12 raw HDR pairs are byte-exact and all12 final RGBA images are byte-exact.
`tools/atmosphere-budget-evidence.mjs` independently recomputes the unchanged
HDR gate from raw bytes and authenticates metadata/source/output hashes.

| Sun/View | Baseline Frame | Candidate Frame |
| --- | --- | --- |
| 0deg ground | 330.039296ms | 2.818048ms |
| 0deg horizon | 200.278016ms | 85.917696ms |
| 0deg sky | 30.932992ms | 32.571392ms |
| -5deg ground | 24.182784ms | 2.818048ms |

These are SEQUENTIAL medians, not paired stationarity. The sky+5.297% fails
the existing5% all-frame nonregression gate, even though atmosphere there costs
only.065536ms. Do not relabel this as an all-state performance pass. Next new
evidence must attribute paired same-input atmosphere cost; not repeat the same
capture unchanged or waive the regression. Full browser and native still open.
The exposure1 target ground image is almost black; equality of stored HDR,
not just the displayed dark image, is essential here. A high-auto-exposure
control remains required: an absolute unexposed budget must not silently become
a larger visible error when the camera amplifies dark scenes. Do not claim the
current12state fixture covers exposure160, path mode or animated smoke.

Candidate suite3635total/3603PASS/32skip/0fail68.016s; real Naga enabled.
AssemblyPASS. Independent reviewer found the QA helper saved but did not assert
HDR PASS; fixed after retaining the original capture. Independent offline
verifier already rejects a failed gate. Four focused verifier/baseline tests
pass, including corrupted raw bytes, forged summary and nonfinite controls.

Archive `docs/evidence/atmosphere-query-budget-20261111/capture.json.gz`,
17583443bytes, SHA2561d3edfd19a68ca3beeb6ae57509972d7e075d75ccec16db5d8a214a3a5bc8aa4.
Pins exact parent camera/UI archives through manifest. Includes original executed
helper bytes; the later PASS assertion does not retroactively change that run.
The original same-frame case is unchanged; the archive additionally retains the
failed paired owner6024 (314.426393s, exit1). Ground/horizon noon pass medians
were exact3.145728/1.6384ms, then sky timestamps quantized to0 or65536ns. The
positive-interval assertion correctly rejected unusable per-dispatch timing.
All three timing resources closed. A later HDR-close assertion masked the first
error in stderr, but the separately saved raw pair failure retains its cause.
Both harness problems were corrected before a fresh owner:64identical dispatches
per sky timing interval; ground/horizon stay1 to avoid excessively long passes.
Raw interval durations remain strictly positive; normalization is explicit.
No renderer source or existing quality/performance threshold changed for this
new measurement. Actual aggregate capture remains pending.

## Reproduce

Use existing trusted HTTPS4173 and NODE_USE_SYSTEM_CA=1. Set
AIR_ROCKET_NEAR_GROUND, AIR_ROCKET_SUN_SWEEP, AIR_ROCKET_UI_LIGHTING,
AIR_ROCKET_CAMERA_RESIDENCY, AIR_ROCKET_VIEW_SWEEP, AIR_ROCKET_ATMOSPHERE_BUDGET
to1. Run `tools/rocket-rhi-frame-gpu.mjs` with the Dawn module, fresh output,
candidate checkout and HTTPS origin. Do not run alongside another owned GPU job.
Validate with `tools/atmosphere-budget-evidence.mjs <capture> <baseline>`.

No automatic retries, default activation, native parity or deployment acceptance
is implied by source assembly, numeric fixtures or this stored-HDR result.
