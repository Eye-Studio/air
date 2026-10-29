# Ordinary Earth Runtime Triage, 2026-10-29

## Provenance And Scope

Clean local c15c57c09020d30c24f6cd9b6e91d785897cc395,
app.ef32a58a8d.js, existing tab1570324723. Ordinary scene URL:
`https://localhost:4173/ground/?scene=earth&framePerf=1&gpuPassPerf=1`.
No QA view, burst, stage splitter, new renderer, resolution change or shader
candidate was selected. Previous Lab was stopped first. Inputs and canvas
dimensions are retained in `evidence/earth-runtime-triage-2026-10-29/settings.json`.
Current local-origin reflections were OFF; required primary Glass stayed ON.

## Observations, Not A Speedup Claim

The same compiler was retained through full demanded Glass readiness. Reported
stage durations include Trace15.329s, DirectLighting38.561s,
GlassPrepare98.896s, GlassExpand16.621s, GlassLighting41.415s,
GlassSolarLighting143.020s, GlassCompose43.096s. Compilation cache state was not
controlled. Console replay timestamps may reflect later buffer delivery, so use
the durations embedded by the application, not event timestamp subtraction.
No shader-change before/after or cold-start speedup claim is supported.

Full-ready status confirms atmosphere ready, reflections ready/idle/idle,
Jolt geographic triangle collider, resident DEM and three ESA photo layers with
NASA nodata fallback. Errors[]; actual image captured. This is data admission,
not proof that every latitude/detail tile is complete or visually correct.

Rolling120-sample HUD at readiness: GPU median45.68ms, Trace7.21ms,
Direct group16.52ms, Atmosphere17.20ms, Glass group4.19ms. CPU total18.15ms,
shadow BVH subset6.40ms. Group timings include multiple dispatches; medians are
not additive stage measurements. Focus/RAF varies between foreground bursts
and~1Hz background, tails are mixed and clocks were not captured at this exact
window. These values locate likely hot groups; they are NOT accepted demo FPS,
a matched A/B benchmark or justification to disable demanded effects.

The actual ready image is obstructed by a nearby large coloured sphere and
shows the actor by the doorway. Do not label this final composition accepted.
Existing source review `earth-camera-sphere-review-2026-10-29.md` establishes
one endpoint-clearance gap, but does not prove the cause of this particular
randomly populated, character-ready DEM view. Keep those claims separate.

Normal return to menu succeeded after capture; no pending GPU/compiler work
was deliberately abandoned. Public Glass was checked only after Earth stopped.
Full goal and Earth/NVIDIA demo gates stay open. Next optimization evidence must
cover total frame cost in the direct/atmosphere groups, not only a cheaper trace
or speculative Glass-only change.
