# View-Cost Aerial Admission Candidate

Material delta from completed HDR/ground-cost gates: current-view CPU sphere-disc
coverage rejects unhelpful inside-shell sky views BEFORE GPU field dispatch. Not
the closed GPU masked-quad implementation, shader rewrite or repeated ground
OFF/ON/OFF. Existing field producer/resolve WGSL stays unchanged.

`engine/render/aerial-body-coverage.mjs` mirrors actual browser pixel-center
projection: view-height normalized UV spans +/-0.5, not +/-1, then tan(FOV/2).
81 shared corner tests classify64 cells. Four strict cone-contained corners
certify the affine ray rectangle lies inside the NOMINAL sphere-hit cone.
F64 relative camera/body subtraction, uncertainty margins, roll/aspect and AA
sample envelope retained. Inside/on/uncertain returns zero. This is a COST proxy,
not real terrain visibility, eligible shader quads or radiance certification.

`chooseAerialField` retains shell/clear/dry/enabled/prepared gates and additionally
requires at least32/64 fully contained proxy cells (fraction>=.5). The threshold
is empirical, not an analytically demonstrated GPU break-even. Rejected views
use canonical atmosphere. Normal field-OFF rendering does not run81 tests.

Optional adaptive owner requests preparation only on an eligible real view,
publishes prepared selection on a real-frame boundary, forces temporal/exposure
reset, drains started work and latches failure until explicit retry. Automatic
admission initially full-target mono only. RHI defaultfalse/browser checkbox
unchecked until runtime/cost gates; public3745 unchanged. UI preference persists
and is EN/RU localized. Existing manual diagnostic mode remains distinct.

## Predeclared Runtime Gate

NEW inside-shell sky-heavy profile: actual ordinary Earth terrain, height1000m,
geoPitch60, clear/dry, same fixed planet-shadows clock. Manual field-OFF/ON/OFF
bursts,240 frames/120 GPU samples each. All exclusion runs must select canonical
atmosphere (no field passes), zero errors/skips/generated frames/truncation.
CandidateON GPU median <= each baseline*1.02 and P95 <= each baseline*1.05;
same display ROI. Report CPU coverage component cost separately, not as FPS.
Thresholds fixed before results; no waiver/retry on cost failure.

Actual preparation/admission/history transitions in ordinary mono view also
required before changing default. Previously completed ground cost and five HDR
captures are retained evidence, not new measurements. Stereo/VR/native/default
and all-camera game FPS remain distinct unaccepted scopes.

## Source Checks

Independent Codex worker implemented pure coverage math/tests and lifecycle
owner/tests; coordinator integrated renderer/current-view metadata/UI. Review
found a manual-versus-pending-auto-OFF race; manual API now rejects until OFF
publication completes, tested against the real lifecycle owner. Revoked queued
demand also cannot start a compiler in a later microtask. No automatic retry.

Five coverage tests include dense independent sphere witnesses across accepted
cells, f32 camera bases, roll/aspect, jitter, large rebases, grazing/inside and
malformed inputs. Component benchmark:1000 warmup then100 batches x100 calls,
Node batch-amortized median42.45us/p9546.68us per estimator call, NOT frame/FPS.
Source/math/GPU dispatch are different gates.

Focused60 tests pass. Final full suite2795/2770PASS/0fail/25 optional-host or
opt-in skips,58.983s; shader assembly passes. Initial full suite exposed17 stale
isolated VM fixtures missing the new owner/checkbox, or one old source marker;
updated with real inactive lifecycle imports/null absence as appropriate.
Clean4d44 build passed in143.6s; native check8.78s/52 existing warnings.
Public default remains unchanged.

## Actual Inside-Shell Sky Exclusion

Clean4d44 runtime, same owner/full source/v3 data, actual terrain/imagery/Jolt:
OFF/ON/OFF whole-GPU medians12.189696/11.468800/11.796480ms,
P9513.041664/12.5861888/12.910592ms. Each run240 real frames/120 timestamps,
no generated/skipped frames, errors or field passes. ON fraction0/tested81:
canonical atmosphere remained active. Both display ROI comparisons were exact
(1974357 RGB components). Predeclared2% median/5% P95 bounds PASS.
Unlocked clocks vary materially; the lower ON time is NOT a speedup or FPS claim.
Raw reports, paired state/images,30 clock observations per mode and analysis:
`docs/evidence/aerial-coverage-4d44-2026-10-31/runtime/`.
Reproduce with `node tools/analyze-aerial-coverage-runtime.mjs <runtime-dir> 4d44fa5e298ec46dd638bb0b55193ab0323c7245`.
Do not repeat this completed zero-coverage exclusion gate unchanged.

## Ground Opportunity Correction

Actual automatic request in the same sky view stayed waiting without preparing.
Returning to the actor produced fraction.5 (32 cells), but the original.75
threshold kept it waiting. That misses the prior measured beneficial ground
case. Lower threshold to.5; retain every shell/full-source/mono/clear/dry gate.
This is a cost heuristic, not benefit proof for every newly admitted view.
Zero-coverage rejection and canonical shader graph are unchanged.
Always enclose all AA phases, including sample0, to avoid admission changing
solely because an unjittered first frame becomes jittered. No WGSL changes.
Boundary and ownership/history tests pass; actual new automatic publication,
ordinary image/history/menu and default-release acceptance remain OPEN.
Read-only Codex review confirmed scope and requested boundary/AA/history checks.
Corrected-source full suite:2800 tests/2775 PASS/0 failures/25 optional skips,
57.356s; assembly PASS. This is not runtime acceptance of the corrected source.
