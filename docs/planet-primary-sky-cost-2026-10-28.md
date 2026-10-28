# Planet Primary Sky Cost

## Completed Cooperative Trial

The same-window cooperativeAtmosphere C run is TERMINAL REJECTED for frame
performance: full-ready total61.47..61.80ms versus B55.90ms. Prepare27.07->.13ms,
BUT atmosphere10.62->42.76..43.02ms; remaining groups are broadly comparable.
This is a net slowdown, NOT a Planet-FPS fix. Keep ordinary defaults unchanged.
Source-labelled events, full AX/JPEG/clock and regional comparison retained
under evidence/atmosphere-body-visibility-2026-10-28/cooperative-c-*.
Static JPEG ROI1,071,065pixels has exactly equal decoded RGB, errors[] after
boot. This is regional agreement, not full-character/planetary quality proof.
Cold prepare21ms/atmosphere18.255s were promising but did not predict frame cost.
No expensive reverse is needed to reject this performance claim; do not repeat.

The scene was returned normally to menu to release GPU. Next implemented
prototype: sky-frame-producer-2026-10-28.md, shared exact32B per-view solar data.
It removes per-pixel invariant camera solar calculations, not the physical
per-ray atmospheric samples. Host/browser/native integration and FPS are OPEN.

## Measured Stage Attribution

Existing same Chrome tab1570324372/1577x1221, fixed qa=planet-shadows,
framePerf=1&gpuPassPerf=1&gpuStagePerf=direct. Bundleapp.9f9fd92611.js,
resident actor GLO field/NASA4layers, cloudOFF, full atmosphere/reflection
readiness; no postboot console ERROR captured. Raw AX and compilation events
are in evidence/atmosphere-body-visibility-2026-10-28/direct-stage-profile-*.

120frame rolling GPU medians (milliseconds):

| Stage | Median | p95 |
| --- | ---: | ---: |
| Direct prepare | 27.07 | 27.39 |
| Local lighting | 0.26 | 0.40 |
| Solar visibility | 2.42 | 2.56 |
| Solar lighting | 1.64 | 1.77 |
| Compose | 0.10 | 0.20 |

Whole GPU frame55.90/p9556.23; atmosphere10.62ms. All FIVE stage labels
appear and the HUD shows no truncation warning; the requested diagnostic uses
240query pairs rather than the ordinary96. The approximate sum of independent
stage medians is31.49ms, NOT a recomputed frame median. The previous unsplit
group was31.4ms; stage splitting changes command-pass overhead slightly.
No separate clock snapshot was retained for this stage run. Do not present
instantaneous FPS HUD as the timestamped GPU measurement or a remote M4 result.

## Actual Call Path

`compactOpaqueDirectTransport` in
shaders/webgpu/ray-direct-transport-builder.js seeds ordinary pixels cheaply,
but every primary MISS calls getPrimarySkyColor(rd). ray-sky.js then executes
camera/scene solar visibility, camera solar optical depth and full twelve-step
view atmospheric integration, each step with a terrain solar query. This is
the actual heavy sky closure inside the measured prepare stage. The solar
shadow stage is NOT the dominant stage in this particular fixed view.

The previous any-hit candidate's fixed A/B is a completed NO-WIN, documented
in atmosphere-body-visibility-2026-10-28.md. Do not repeat that experiment.

## Next Controlled Run

The existing cooperativeAtmosphere=1 opt-in is now running in SAME tab/window,
same fixed QA, data/settings and Direct stage profiling. No code rebuild,
normal-default change or production deployment. Other tab1570324445 is menu;
there is only one active rendering/compiling scene.

This is NOT the rejected simple primary-sky ownership transfer. Existing
ray-atmosphere-cooperative.js distributes twelve solar sample calculations
across lanes and reduces the original equations in order. Its primary sky
compositor preserves the pre-glow F16 round-trip and clipping conventions.
Existing raw/composite GPU controls are documented in
atmosphere-cooperative-2026-10-27.md. Dry/clear capability is explicit; native
frame integration and ordinary promotion remain open. Parked raysPerGroup
generalization retains the default4-ray emission; secondary-sky opt-ins are off.

Preserve the current live compiler. Required next evidence: full-ready C
image/console/clock/viewport, actual prepare and total atmosphere/GPU cost,
regional screenshot comparison, and whether total startup merely moves cost.
Do not accept a tiny prepare time alone; the terminal atmosphere may grow.
Cloud/water/native/ordinary-scene and all original full-goal gates remain OPEN.

## Independent Future Contract Review

Codex air_platform Cicero completed a read-only review; no edits, GPU or
performance claim. A future per-view SkyFrame could contain TWO vec4f values
(32bytes): separate camera/scene visibility factors and camera solar RGB
transmittance. Preserve multiplication order, the negative-depth sentinel,
atmospheric enable gate and camera-glare extinction betaM*0.35, not the full
scattering extinction. This proposal is NOT implemented by the current C run.

Existing scene has seven storage buffers; transport scratch uses the eighth.
A ninth storage CONSUMER would exceed the requested baseline, irrespective of
adapter maximum. A dedicated STORAGE|UNIFORM buffer could be produced as
storage in a separate earlier pass, then consumed as uniform (e.g.binding19),
never aliasing write and uniform views in the same pass. Browser/native header,
layout and ownership contracts would need joint implementation/real GPU checks.
Do not write the existing frame uniform in place or silently reuse stereo slots.

Produce per coherent view snapshot, with camera/height/body/Sun/atmosphere,
box+sphere geometry, coordinate rebase and relief generation dependencies.
Preserve through late actor/rigid consumers and retire with graph/device work.
Current scene solar visibility does NOT include character triangles; adding
them would change semantics. All rd-dependent sky/body clipping, stars, glare,
clouds and view integration remain per ray. Validate cooperative consumers too.
