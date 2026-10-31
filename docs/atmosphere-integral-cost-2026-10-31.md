# Complete Atmosphere Integral Cost

## Material Delta

The prior directional camera/body trial measured ONLY a global-relief root
component (2.965->2.171ms), not complete body ownership or sky scattering.
This successor consumes actual AIRATM01 frame75/tile5 with full binding16
terrain, all canonical Sun optical-depth work and the complete12x4 atmosphere
integral. It reuses the existing scoped directional transform unchanged; no
root parameters or rejected microtrial were retuned. Old full Solar pipeline
creation115->127s remains a failed startup observation, NOT rerun or superseded.

No ordinary engine shader, host, configuration, default or public runtime
changed. Original game/world/native/water/VR goal remains intact.

## Work Attribution

tools/candidates/atmosphere-workload-counters.mjs instruments eight helper entries
in an isolated replay, with private per-invocation reset and separate camera
body versus integral phases. Original8 output words are preserved;16 count
floats follow them. This counts ENTRIES including early returns, not successful
intersections, memory traffic or independent time. Instrumented timings are not
used for cost acceptance. Counters reject the directional arm, whose cloned
helper entries would otherwise be omitted by the canonical hooks.

tools/candidates/atmosphere-counts-analysis.mjs checks PASS/error-free reports,
dense uint32 words, extents/markers, original-bit equality and finite nonnegative
integer counts below2^24. Independent Codex worker implemented the analyzer and
six negative/ownership tests; coordinator reviewed and ran it on actual reports.

| Helper Entries Across913 Rays | Camera Body Phase | Complete Integral Phase |
| --- | --- | --- |
| Body queries |913|10956|
| Global relief TraceSample |45891|2716|
| Terrain local queries |913|10956|
| Terrain triangles |0|0|
| Density samples |0|54780|
| Sun optical depth |0|10956|
| Global relief roots |913|10956|
| Terrain height samples |0|0|

Camera relief entries9..1025/ray, integral2..49/ray. Full local-terrain storage
was supplied, but this tile did not execute terrain triangles/height samples.
Do not generalize this distribution to other tiles, horizon views or terrain
occlusion. All7304 original words exactly match the uninstrumented archived
baseline.913completion records/errors[]. Counter pipeline wall18481.7862ms,
cache uncontrolled, NOT cost/FPS.

## Uninstrumented Complete-Integral Pair

buildAtmosphereWorkloadReplay(packet,'sky-directional') applies the existing
solar-sky-body-directional source transform before selecting the replay entry.
Only that entry's initial camera body query uses the six cloned helpers.
Original field/root, density, Sun optical depth, integration and complete
terrain masking/nearest selection remain unchanged. Pins validate original
callers before transformation; unknown variants and non-dry manifests reject.
This empirical directional bound is NOT a general portable f32 certificate.

stage-atmosphere-replay.mjs accepts optional mode canonical/counters then
variant canonical/sky-directional. Counter mode requires canonical. Fixture
pairing verified identical descriptors, raw input hashes, capture/frame/source
generations, source hashes and absence of instrumentation before execution.

Actual RTX3060Ti/Vulkan617.42, SAME device, four warmup batches,16 retained
alternating AB/BA batches, eight dispatches per arm, timestamp period1ns:

| Arm | Median Per Dispatch |
| --- | --- |
| Canonical complete integral |4.710452ms|
| Scoped directional camera clipping |3.293378ms|

30.0836098% lower GPU cost in THIS913-ray complete-integral workload. All7304
output words match both arms and the earlier uninstrumented output; errors[],
913completion records. Clock frequencies were NOT locked. Pipeline creation
71.99/17655.2404ms is cache-uncontrolled and does NOT establish startup savings.
No frame/FPS, full Solar cost, browser-output oracle or artistic acceptance.

## Evidence And Acceptance

docs/evidence/planet-regression-isolation-2026-10-30/ contains:
atmosphere-counts-{fixture,receipt,report,summary}.json and
atmosphere-integral-pair-{fixture,receipt,report,summary}.json.
The existing atmosphere-body-frame75.airatm.gz is the exact input archive.
Stage its canonical resources into a NEW directory; the archived pair fixture
can execute alongside those exact four input files using gpu-buffer-fixture.
Raw reports retain both output arms and all timing samples/order. Summaries
validate fixture/source/input hashes and recompute medians from raw batches.
Do not rerun this completed pair unchanged.

42combined tests PASS/0skip/0fail827.6ms, including actual Naga for canonical,
instrumented and directional complete-integral closures. Source projection
tests preserve helper arithmetic and entry-only redirection; they are not GPU
execution proof on their own. GPU sessions94380(counter) and98514(pair) are
TERMINAL. No browser action, new window/server or public deployment this turn.
Independent Codex source/evidence review found no blocking acceptance issue;
confirmed entry-only redirection, counters guard, identical input identities and
raw timing units/protocol. Counter builder snapshots source/count metadata before
awaiting selector loading; mutation-during-await is covered in the source tests.

This is a positive NEXT consumer gate, not permission to promote. Full Solar
cost/startup, whole-frame cost, moving/horizon/HDR/other tiles and native/browser
host acceptance remain OPEN. No gain is assumed for sunlight/surface callers.
