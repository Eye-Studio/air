# Current-Cohort Specular Stage Cost

Source03116ae1a100b1688c6d52103b89e5cb50c8b75e, app.81fda58083.js, same trusted
local QA route/fixed Earth/terrain35/12|terrain/16/2880/1072 as aerial cost trial.
Only additional query gpuStagePerf=specular enables individual-stage labels.
Aerial field remains OFF/not prepared. Same pixelScale2 and1577x1119 presentation.
This is diagnostic attribution, not a new optimization or ordinary FPS result.

All required pipelines ready before one240submitted-frame burst.120 retained
timestamps per group, no query truncation/skips/throttling/background/uploadbusy;
observer errors[]/generatedFrames0. Whole encoder median47.120384ms,p9548.693248ms.

| Specular Stage | Median GPU ms | p95 ms |
| --- | --- | --- |
| Prepare |0.589824|0.917504|
| Expand |8.192000|8.585216|
| Lighting |0.360448|0.524288|
| SolarLighting |11.010048|11.341005|
| Compose |0.393216|0.524288|

Other groups: Trace6.750208, Direct4.980736, Glass3.080192, Atmosphere10.092544,
Output1.048576ms. Group medians are not paired sums. No concurrent clock capture
was made for this burst; do not call it locked-clock or a fresh FPS comparison.

Actual warm-cache-uncontrolled startup still unacceptable: RHI created119597.1ms,
reflection readiness491812ms. This precision profile intentionally does not use
ordinary progressive/lazy startup. Specific compilation observations:
glassPrepare70.440s, glassExpand11.165s, glassLighting27.253s;
specularExpand11.947s, specularLighting26.213s, specularSolarLighting95.668s,
specularCompose49ms. Never sum replayed logs from another document as this run.

Evidence prefix specular-stages-03116 in
docs/evidence/planet-regression-isolation-2026-10-30: -report.json, -compile.json,
.jpg. Raw report includes all group counts/CPU/RAF counters. JPEG is display
evidence, not HDR/radiance acceptance. Returned to menu after capture; RHI
retired628665.2->628996.7ms (331.5ms),362realframes/errors[]. Retirement JSON saved.

## Next Decision

The expensive group is not merely the cheap prepare/compose boundaries. Expand
geometry and SolarLighting account for almost all of it. Do not launch another
whole-scene dataflow microtrial without a material change that can affect these.
The same-position height reuse result (~.020ms isolated) does not address the
scale of this cost. Previous counterfactual Sun queries at reflected origins do
NOT represent actual SolarLighting/atmospheric sample rays; inspect/capture those
actual production callers before drawing new conclusions about their tails.
Keep current full scene features, detail streaming and exact source provenance;
no silent terrain/sky/reflection removal to obtain a performance number.
