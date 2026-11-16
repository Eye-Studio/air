# Progressive emitter browser admission

The browser previously forced progressiveCore=false whenever localEmitterDemand
was selected. The combined path is now admitted only for loopback precision QA
with exactly one each of framePerf=1, localEmitterDemand=1 and progressiveCore=1.
Public/LAN ordinary behavior and existing precision controls remain unchanged.
The local test uses `qa=planet-shadows`; it is fixed Earth QA, not Rocket or an
ordinary browser performance cohort.

## Real browser finding

The first actual Chrome run reached 79% and waited for reflection pipeline
warmup before scheduling any frame. Reflection preparation awaited core
preparation, but progressive core starts only after the first submitted preview.
This was a genuine boot dependency cycle, not slow shader compilation.

Boot now skips that eager QA reflection wait only while core state is preview;
setupPrecisionQA still runs. Existing asynchronous reflection preparation and
the first-preview compiler fence remain intact. An extracted boot-block test
executes both preview (no eager wait) and ready (existing eager wait) cases.
Policy tests reject public/LAN admission, missing flags and duplicate flags.

After one reload with the changed code, real Chrome produced preview frames
(13 completed frames observed) and began directPrepare compilation. No console
errors appeared at that observation. This proves escape from the boot cycle,
not completed canonical transition, image equivalence, startup speed or FPS.
GPU timestamps/RAF still reflect low-frequency/one-second scheduling conditions.
Do not use cache-warm trace242ms/preview4ms/output11ms API waits as cold timing.

Independent read-only review found no further core-before-RAF wait on this
combined planet path. Optional Rocket/forest/terrain-primary loading timing is
not covered. Previous full-RHI cost rejection remains in force.

Later observation reached68 rendered preview frames without a console error.
DirectPrepare completed in66,815ms, resolve18ms, then atmosphere preparation
started. This run uses full-source precision relief, unlike the earlier
single-point Rocket observation: do not compare these different leaves/scenes
as a startup speedup. The long preparation is still unresolved. The live QA
tab remains on this exact combined Earth route; do not restart pending
compilation solely because observation ended.

## Canonical publication observed

The same unchanged live run subsequently left PREVIEW: the marker disappeared,
atmosphere became ready, and actual direct-tiled-light-transport plus atmosphere
GPU pass samples appeared (27 observed samples at that point). Console errors
remained empty. Optional glassPrepare was still compiling, so this does not
qualify reflection completion or final image equivalence.

The absence-policy directLighting pipeline API wait was64ms; atmosphere24,115ms.
This proves preparation/publication progress for this route, not an isolated
compiler causal experiment or a cold-start ratio against the different Rocket
source. Shader preparation as a whole is still slow. Pending ON transitions,
lights-on image controls, completed reflections and ordinary CPU/GPU cost
acceptance remain open. RAF still roughly1s excludes an ordinaryFPS claim.

## Next distinct integration boundary

Independent review traced remaining DirectPrepare work through
getPrimarySkyColorFromProMiss into same-view Sun visibility/transmission and
per-ray atmospheric scattering. Existing primarySkyViewState already factors
the common view values into a16B producer and is not excluded by progressive
or emitter guards. Do not implement another split. Combined lifecycle coverage
must prove producer readiness before Direct publication. Frozen v3/v4 matched
RHI results are in `primary-sky-view-matched-rhi-2026-11-16.md`; older
surface/night cost regressions and missing moving/stereo/browser acceptance
remain relevant. The larger primarySkyQueries route is incompatible with
emitter demand and is not a substitute for this producer.
