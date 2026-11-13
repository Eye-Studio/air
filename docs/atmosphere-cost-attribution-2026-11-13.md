# Atmosphere cost attribution follow-up

## Radial Shortcut Audit

Current `global-relief.js` intersectGlobalReliefDistance already intersects the
outer shell R+globalRelief[5] before sampling; adding the same global outer-sphere
guard is redundant. A Boolean inner-shell shortcut remains unimplemented:
independent Codex review confirms globalRelief[4] unions parent/actor/camera
packet minima (point-relief.mjs), not authored explicit patches/basins.
ray-intersections.js masks global roots under replacement footprints; geometric
crossing does not establish patch closure or the bounded solver's success.
Do not replace visibility with positive inner-shell intersection yet.

Host source review found packet extrema selected from already-F32 height nodes;
ordinary conversion of these selected extrema is not itself a demonstrated
inward-rounding bug. No speculative rounding edit was made. This does not
certify rounded composition, minimum radius, or final scene surface closure.
The earlier prerequisites in renderer-candidate-decisions-2026-10-31.md still
apply. This audit rules out two shortcuts; it is not an acceleration result.

Actual afternoon profile excludes horizon-budget acceleration: reconstructing
Sun and camera-to-body radial vectors from retained CPU words40..42,4..6,56..58
gives zenith cosine0.26669122267793605. Selected budget policy requires absolute
cosine below0.1. Therefore copying that policy into root cannot accelerate this
specific observed view. The ordinary profile summarizer now exposes that
condition (not policy application/GPU visibility); real snapshot plus zero-Sun
controls test it. Do not launch a budget candidate as a fix for this cohort.

Afternoon independent Codex review found a QA provenance mismatch: runner
passes atmosphereQueryBudget1e-4 for atmosphereBudget/profileCapture, but current
root RHI has no such parameter or budget transform. Delivered selected source
has a separate policy. Do not describe root executions as budget-enabled merely
because the requested option appears in settings. Runner now refuses requests
when selected host lacks EngineAtmosphereQueryBudget.build before RHI creation.
This necessary admission is NOT proof of application; module presence alone does
not qualify a selected pipeline. One focused host test covers malformed/missing
module and explicit request types. No GPU/FPS acceleration or policy merge.

Read-only coordinator and independent Codex review of selected
`.air-agents/startup-priority-20261112` source after the failed cache experiment.
This is source evidence, not a new hardware profile or acceleration result.

The finite-primary chain is applyProEffectsAtmos -> bounded/unbounded segment
integrator -> solar visibility -> intersectGravityBody -> distance-only terrain
intersection -> intersectGlobalReliefDistance. The bounded policy's unoccluded
upper integral removes terrain visibility; it does not traverse terrain twice
for the same sample. Repeated optical quadrature is separate work and already
has a prior reuse experiment. Do not rediscover it as a new optimization.

Each retained solar sample has a different origin and position-dependent bias
direction. Shared Sun direction does not certify equal visibility, even for
adjacent samples/pixels. Marcher positions also change. Ordinary common-expression
elimination cannot reuse these results without a spatial validity proof.

Measured cached results remain in parent-cache-full-rhi-cost-2026-11-13.md.
They establish a cost failure, not a causal claim about register spills,
bandwidth or a specific instruction. Earlier Nsight captures concern different
shader/source regimes and cannot substitute for this selected atmosphere.

Next diagnostic is a bounded hardware capture with pass markers over the
unchanged selected full RHI. Keep exact module/source identities and actual
launch settings. Compiler/startup time and instrumented GPU counters must stay
separate from uninstrumented whole-frame median/P95 and ordinary browser FPS.
No source, threshold, quadrature or terrain bypass is authorized by this audit.

`AIR_ROCKET_PROFILE_PASSES=1` now enables QA-only pass debug groups in
tools/rocket-rhi-frame-gpu.mjs. Default/0 preserves original device identity.
The early device wrapper composes with later encoder observers. Marker namespace
is AirLocalProfile/workload, explicitly NOT reference/candidate ownership.
Settings, final reports and conditional helper snapshots retain the opt-in.
28focused CPU tests cover forwarding, strict flag, error cleanup and pair-layout
contracts. No GPU/Nsight capture has yet exercised this new Rocket marker path.
