# Planet Primary Sky Cost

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
