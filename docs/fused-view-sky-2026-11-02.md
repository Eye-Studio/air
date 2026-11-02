# Fused Current-View Sky Field: Cost Rejected

Research-only successor to source candidate2fd13a8a. Actual game GPU execution
now exists. This method is CLOSED for the measured Earth workload, not a
performance fix, default selection, native integration or public release.

## Method And Ownership

`shaders/webgpu/fused-view-sky-field.mjs` adds complete four-primary-MISS quads
to the existing positive-surface aerial producer. One local-view rgba32float
field stores invalid alpha -1, positive surface layers 0..1, and SKY layers
with alpha -2-physicalAlpha. Direct Prepare and Specular Solar accept only
finite SKY tags. Bilinear lookup failures retain ONE canonical integral call
site per consumer. Surface producer math, original aerial resolve, geometry,
Sun disk/glare, stars, clouds and ring glow remain canonical. This angular
interpolation is not exact radiance or nearest-root certification.

The producer moves after Trace; the original late aerial owner borrows the
same current-frame field and skips only its redundant producer. Optional
stage-local group1 overrides restore ordinary groups on every transition.
The field owner checks source/encoder/scene/target/view identity, owns one
texture per slot, fences replaced textures and never destroys borrowed game
targets. Unsubmitted encoders must be discarded before abort/dispose.

The loopback QA controller/page use the ACTUAL game sources and layouts, not
standalone kernels. Actual game modules need canonical pruning before the
strict source builder; synthetic pruned-source tests had not caught that
integration requirement. Precision QA deliberately disables automatic aerial
admission, so QA explicitly prepares/enables the accepted baseline field and
observes its next actual view before preparing the candidate. Both cost arms
therefore use the same baseline aerial policy. No scene/domain bypass.

## Actual GPU Results

Same Chrome3/tab1570325110, existing trusted HTTPS4173, accepted local game
app4666140bcb plus explicit raw RHI overrides. Internal788x559, fixed Earth
precision pose, actual trace/direct/glass/specular/atmosphere/output plan.
No extra server, tab or native application was started.

Independent queue NaN poison before a real field production/copy found:
11864 SKY,70569 surface,27887 invalid-boundary cells,0 nonfinite/other,394x280.
Thus the field was actually written, not an all-fallback image coincidence.
This probe/copy was excluded from all cost frames. A deliberately omitted
fused producer negative-control run was NOT performed; do not claim it was.

Original/original control: all eight GPU fields raw-bit exact,invalid0.
Original/candidate: primary/albedo/material/auxiliary raw-bit exact; affected
direct/HDR/atmosphere/scene each3573 differing words,all finite,alpha exact.
Actual scene display-transfer RGB errors: mean3.4370331203542867e-7,
RMS6.780967202720699e-6,p99.9 .0001504432204056938,
max .0001707909048655476 (max .04355/255).
Predeclared limits mean.5/255,RMS2/255,p99.9 4/255,max24/255 PASS.
This is fixed-view pre-late-actor/post quality, not moving/native/full quality.

| Mode | Full GPU Median ms | p95 ms |
| --- | ---: | ---: |
| Original before |36.306944|45.4885376|
| Fused field |37.093376|45.481984|
| Original after |36.536320|45.1674112|

Each run submitted240 bounded GPU frames; tables use last120 timestamp samples.
Candidate was2.166%/1.525% SLOWER than the two controls, failing the declared
at-least5% median improvement gate. Candidate frame count256/producer256,
fallback0/comparison0/probes0. Original arms273/260 actual source frames,
fallback0/comparison0/producer0/probes0; extra counts include ordinary frames
outside each bounded burst. These are not foreground/browser FPS measurements.
Do not tune interpolation size or repeat this same method to rescue the gate.

Console/GPU errors0 during completed field/image/cost gates. Returned to menu
normally to retire the scene; no GPU job remains. The final cleanup `finally`
fix following independent review has three focused rejection/drain tests, but
the running QA page imported the earlier cleanup version. No actual device-loss
lifecycle claim. Final QA-only cleanup/tests postdate the full suite/build below.

## Verification And Delivery

21 focused shader/owner/Naga checks PASS, including actual-pruned producer;
8 transport bind/profiling checks PASS;31 quality/demand checks PASS.
Full Node suite2956tests/2929PASS/27skip/0fail,89.040s,concurrency4.
Production build PASS141.5s,app ecf4595eaa,character ad414e9e11,
styles be87a848e6,dirty research2fd13a8a. That build was NOT the executed game
artifact and is NOT deployed. No new Cargo/native gameplay check this turn.

Independent Sagan review added eight owner tests and found the QA disposal
path skipped field/probe cleanup if runner disposal rejected. Fixed with
`finally`; final focused lifecycle/quality/owner14checks PASS; worker closed.
Cursor executor breaker retained; no paid retry.

Evidence: `docs/evidence/fused-view-sky-2026-11-02/` contains raw eight-field
reports, field proof, three GPU burst reports/source counts, image and logs.
Public runtime remains ba1c76106f219fd14237ea07c3d0ceae0baeb23a;
main docs2fa452b6. No rejected optimization has been published to the game.

## Next Material Gate

Stop current-view/LUT sky work for this workload. The existing complete planet
mesh path already advanced through aggregate storage, source ownership and
exclusive frame admission: latestffd4bc77 on `codex/shared-terrain-bvh-20261101`
in `single-point-cohorts-main`. Do NOT implement those pieces again from the
stale4237a878 receipt. Read its LATEST handoff and exclusive-host receipt first.
The observed10.289ms mesh frame was at a different10km pose without actor and
is NOT a matched speedup. The missing next gate is old/new SAME-ground-view
geometry/HDR AND whole-frame cost with actual actor/terrain/source transitions.
Later curved-range candidate on that branch was already cost-rejected; no retry.
The original world/game/native/water/VR/performance goal remains open.
