# Combined sky-view browser execution

## Controlled scope

The previous combined Earth QA run reached core/atmosphere/base reflections
ready before navigation. Its visible scene contained the house and reflective
spheres. Then the SAME QA tab navigated once to the same fixed planet-shadows
route with primarySkyViewState=1 added. Other tabs and servers were unchanged.
No compiler was interrupted to start this changed-route test.

Explicit flags were framePerf=1, gpuPassPerf=1, compilePhasePerf=1,
localEmitterDemand=1, progressiveCore=1 and primarySkyViewState=1. Target was
788x559/display1577x1119, full precision relief source, fixed QA daylight/camera.
This is not the ordinary Rocket source or user workload.

## Observed real GPU result

Chrome produced preview, prepared the existing sky producer, then transitioned
to core/atmosphere rendering. PREVIEW disappeared. The GPU HUD recorded23 actual
`Primary sky view prepare 0` samples alongside Direct and atmosphere passes;
the producer median0.52ms/P950.66ms is diagnostic under the current clocks,
not an accepted cost comparison. Console error observations remained empty.
Optional glassPrepare was still compiling at the final observation.

Actual logged pipeline API waits: primarySkyViewPrepare8,805ms,
DirectPrepare34,696ms, atmosphere18,646ms, DirectLighting57ms and
DirectSolarVisibility20,931ms. The producer+consumer sum43,501ms is less than
the previous unsplit DirectPrepare66,815ms observation, but order/cache/clocks
were not controlled. This is NOT a cold-start speedup, aggregate startup
qualification, causal compiler comparison or ordinaryFPS result. Overall
preparation remains too slow and optional reflection solar leaves are unchanged.

The baseline screenshot had completed reflections; the changed run did not.
They therefore do NOT establish image equivalence. Lights-on, moving/stereo,
completed-reflection images, normal-clock full-frame cost and native acceptance
remain open. Prior surface/night regressions and emitter cost rejection remain
authoritative; no default flag or production delivery changed.

The QA tab remains on this combined sky-view route with optional compilation
active. Reuse it; do not repeat the successful producer/core execution or
restart its compiler just to obtain another observation.
