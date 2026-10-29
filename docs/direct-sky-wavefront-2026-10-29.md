# Direct Sky Wavefront Candidate

STATUS: CLOSED / REJECTED for promotion after the executed ground total-cost
gate below. Keep default OFF. Do not repeat this unchanged candidate or promote
it from numeric equality/shorter individual compilation alone.

This is a default-OFF candidate addressing the measured per-miss sky cost in
Direct Prepare, not a claimed FPS/compilation fix or another cooperative layout.

## Shared Method

`ray-direct-sky-wavefront.js` extends the dry tiled Direct graph with setup,
12 independent Z optical-depth queries and ordered sky composition. The same
12-view/four-solar quadrature, body clipping, scene/camera solar visibility,
stars/glare/ring glow, alpha, units and subsequent surface lighting remain.
All math is derived from canonical factories through checked unique fragments.
There is no LUT, shared-memory reduction, workgroup barrier, sample reduction,
previous-frame culling or proxy geometry. Global dispatches replace the nested
per-pixel solar-query loop; the final reduction keeps the original sample order.

One128B record contains the original color/visibility at0/12, ray direction/
body distance at16/28, path at32 and12scalar depths at40. Tile-wide camera
visibility/transmittance are owned only by invocation(0,0,0) in record0 at96/
112, even if that pixel is not a miss. Later dispatches read this snapshot.
Existing bounded scratch and group2 binding0 are reused; no extra storage slot
or frame-uniform field is added. The host selects the shared8stage table with
skySamples depth12. Inactive fields are never read before their producer.

Cloud banks retain the same128B ABI/table: three new entries do no sky work,
then the original cloud-aware prepare calculation runs. Default/water/Lab
graphs retain their existing stages and sources. Mixed cooperative/SkyFrame/
LUT/deferred ownership is rejected, not silently selected.

Browser opt-in is loopback +framePerf=1+skyWavefront=1, with an explicit dry
world. Ordinary/public defaults are unchanged. Shared shaders/stage metadata
can be consumed by both hosts; native runtime scheduling is not yet enabled.

## Executed Checks

Codex Herschel implemented only the shared builder and its tests; coordinator
reviewed128B ownership, added manifest/RHI/app wiring and numeric GPU gate.
Worker closed. Actual Naga validated32production clear/cloud/relief modules
and26fixture modules; that is not GPU pipeline execution.

Actual Chrome RTX3060Ti deterministic gate:5580HDR components exact/maxError0,
clear/cloud banks, atmosphereON/OFF, disabled sun, zero density, empty/clipped
paths, partial tiles, stereo-offset coordinates, scratch reuse and undersized
capacity. Omitting each of setup/samples/compose is rejected (3controls).
Geometry/lighting boundary functions are deterministic stubs; this is not full
terrain equivalence, images or performance. Reproduce via
tools/direct-sky-wavefront-fixture.mjs and tests/direct-sky-wavefront-gpu.html.
Evidence numeric-v3 under evidence/direct-sky-wavefront-2026-10-29. The final
gate alternates grouped production-style and separate compute passes, and also
checks nonempty zero-density paths. Earlier numeric-v2 contains3420components.

Initial harness requested too few storage textures; corrected to the renderer's
device-limit policy. A second harness incorrectly emitted nonzero clouds in the
clear reference; corrected without changing candidate equations. Preserve the
unfiltered historical error log separately from the final passing gate.

Full development suite after host/mock fixes:2522PASS/1skip/2523total54.6s with
Naga enabled (before the later fixture-regression file). Clean production
artifact, actual real-geometry pipeline cost, fixed-view total GPU/image A/B,
ordinary startup and native/public gates remain OPEN. Never infer a win from
more/smaller shaders or the deterministic numeric fixture.

Clean release test follow-up: the rejection test previously requested the
private SkyFrame mode from an older public factory, which simply ignored it.
The fixture now inserts an explicit incompatible SkyFrame declaration and
requires rejection. This tests the same safety invariant without depending on
unreleased host features. Clean candidate1d8ffb0c:2413PASS/1skip/2414total,
50.7s, Naga enabled. This is source validation, not a real-scene speedup.
Its production build completed104.5s (app.cea5fe722b.js, dirty=false).
The existing sole local HTTPS4173 server now serves this candidate; previous02
artifact is recoverably parked at .air-agents/dist-before-sky-wave-1d8ffb0c.
No public branch promotion or deployment follows from these checks.

## Fixed Ground Baseline

Local candidate1d8ffb0c, skyWavefront absent, qa=planet-shadows,
framePerf/gpuPassPerf/gpuBurst=1, manual240submitted frames. Physics/time and
camera fixed, seed0x414952; rolling last120samples: totalGPU45.187ms,
Direct19.268ms, Atmosphere12.517ms, Trace7.766ms, Glass3.408ms. Actual scene
submissions286, no throttled/foreground/background skips. This fenced diagnostic
is not foreground FPS. A finite nvidia-smi sample during/after the burst reported
P0,1830..1905MHz graphics,7001MHz memory. Evidence ground-off-report.json/image/
AX/logs. Required atmosphere/reflection pipelines and local DEM were ready;
WorldCover4layers reported. Image has the inherited coarse flat-looking floor
and fixture spheres; do not call ordinary Earth visual quality accepted.

## Executed Comparison And Rejection

ON used the same artifact, fixed view, settings, DEM address and4photo layers.
Its240frame burst yielded425scene submissions/no skips, last120GPU samples:
total45.744ms, Direct20.185ms, Atmosphere12.386ms, Trace7.733ms, Glass3.408ms.
Finite clocks during/after burst: P0,1875..1905MHz graphics/7001MHz memory.
No current-run console errors; unfiltered historical logs retained. Captured
images show the same fixture composition, not a pixel-equivalence measurement.

Total did NOT improve (45.187 ->45.744ms); Direct worsened19.268 ->20.185ms.
This is sufficient to reject a global performance promotion. Space/native/
ordinary/public acceptance is deliberately NOT pursued for this losing trial.
Numerical correctness is not a performance result. No default/public change.

Observed compilation: baseline DirectPrepare45.615s; candidate SkySetup19.311s,
SkySamples8.797s, SkyCompose0.105s, DirectPrepare0.055s. These are successive
runs with uncontrolled driver cache, not controlled cold startup. Both runs
still incurred minute-scale glass compilation; no whole-startup fix follows.

Candidate stopped through menu and artifact recoverably parked at
.air-agents/dist-rejected-sky-wave-1d8ffb0c. Local soleHTTPS4173 restored accepted
02c4910c/app.8a33f2d108; public runtime02/main95 unchanged. No worker, build or
extra server remains active from this trial. Full original goal stays open.
