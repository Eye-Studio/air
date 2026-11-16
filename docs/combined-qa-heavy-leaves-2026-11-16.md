# Combined QA: remaining heavy leaves

The existing combined Earth QA run was inspected without reloading or
interrupting compilation. It progressed from glassCompose to
specularSolarLighting; a later observation showed62.5s elapsed in that leaf.
This is not evidence of a terminal compiler hang.

Visible Chrome logs recorded glassPrepare134,379ms, glassExpand21,284ms,
glassLighting56ms and glassSolarLighting211,812ms. These are pipeline API waits
on the full-source precision QA route, not isolated compiler CPU times or
ordinary Rocket timings. Core rendering continued; optional reflections were
not yet ready. RAF remained about1s, so no ordinaryFPS acceptance follows.

The planned combined sky-view browser navigation was not started because this
owned QA run was still preparing optional leaves. Do not restart a live
compiler merely because an observation or goal turn ended.

## Recovered rejection, not a new experiment

The historical ledger referenced a missing detailed Glass split report. It was
recovered with `git show 4546cdee9:docs/glass-solar-scene-validation-2026-10-30.md`
and restored at that path with an explicit historical header. No GPU rerun or
runtime source change occurred during recovery.

That report pins selective candidatecbc4e16d and same-scene manual240-frame
bursts. OFF fullGPU median42.795008ms versus splitON43.745280ms; baseline solar
compile107,951ms versus visibility20,854ms + lighting89,969ms =110,823ms.
Timing/cache order was uncontrolled; these values reject promotion, not prove
universal causal percentages. The shorter longest stage did not improve total
preparation. Do not reimplement or repeat that unchanged split.

Current source audit confirms Glass separates local from solar/sky, but the
solar leaf retains both surface directional visibility and miss-sky scattering.
`sunAtmosphereColor` also reaches opticalDepthToSun and a body intersection.
Directional-shadow and optical-depth rays have different biases and cannot be
merged as duplicate roots. No genuinely new whole-closure fix was established
by this audit. Existing sky-view shared-state lifecycle tests remain the next
distinct qualified integration boundary, not a cure for every Glass leaf.
