# Primary-only bounded timing epochs

Successor to11fd1fb52, isolated candidate only. No shader/default/public/native
change; this is measurement infrastructure, not itself a performance gain.

## Method

`rhi/webgpu.js` GPU timer captures an integer epoch when an encoder begins.
resetEpoch requires live/idle ownership, does not release busy slots or reuse
their buffers. Delayed samples from older epochs are discarded. Map promises
are tracked; drain waits submitted maps through success/rejection/disposal.
RHI exposes beginGpuTimingEpoch and waitForGpuTiming; ordinary render never
awaits maps. GPU burst's diagnostic chain waits queue then timestamp readback
before counting a completed submitted frame and making the final report.

`env/browser/app.js` manual loopback burst now accepts primary-only flags with
primaryMeshControlQA, rejects aggregate-mesh flags in that mode, and still
retains the old separately gated mode. Requires installed cover, canonical core,
selected reflections ready, mono free camera and real timestamp support.
Every start makes a fresh epoch before clearing CPU/GPU sample rings. Reports
include epoch and start/end primary source/mode/camera/basis/render dimensions;
mid-series and final changes invalidate primarySelectionStable. Primary-only
series freeze simulation dt. Ordinary game and manual stopped state do not.
Seed checkbox refuses a mode change before touching the RHI during a series.
Existing fixed240 submitted-frame limit, one render chain and scene abort remain.

## Checks

Independent Codex Pasteur changed only gpu-pass-timing tests:14PASS including
six new epoch/drain/busy/failed-map/disposal tests. Coordinator focused policy,
readback fence, primary readiness and busy-toggle tests pass. Full initial suite
had one stale literal-source assertion for `if (precisionQA) dt=0`; replaced with
a truth-table test preserving QA freeze and testing explicit primary burst only.
Final3783total/3751PASS/32skip/0fail47.780s, existing Naga validator enabled.
No runtime/FPS acceptance follows from these mocked checks.
After adding the raw-series analyzer regressions: full3786total/3754PASS/
32skip/0fail43.497s, existing Naga enabled; process exit0 recorded.

Actual private stage: app82e8f0b5fc/character1a9d1ba752/workerb98aa7eba3;
existing Chrome3/tab1570324723/serverHTTPS4173, no new process/window/tab.
Query sceneearth/framePerf1/gpuPassPerf1/geoLat23/geoLon0/geoHeight4000/geoSun1/
planetPrimary1/planetInterpolation1/primaryMeshControlQA1/gpuBurst1/
gpuBurstStartmanual. Installed258chunks/view1/source1/plan1 and six imagery
layers; no unprepared equatorial point tile request. Canonical core/reflection
preparation still ongoing at first observation, so burst was not armed yet.

## Actual Warm Cost Result

Same scene/device,258chunks,788x559 render, free camera at23/0/4000m, six imagery
layers, core/reflections ready. Four manual240-frame series ran to completion.
Series1 ON (epoch1) is excluded: canonical atmosphere was still selected, while
later series used the newly prepared aerial-field pair. Primary/Solar stability
flags alone do NOT cover this independent publication. Pass-family comparison
rejects mixing these observations; do not retime or promote that warm-up as a win.

Valid canonical/seed/canonical bracket (epochs2/3/4), each retains120 whole-frame
timestamp samples after240 submitted frames, no query truncation or skips:

| Mode | Whole GPU median ms | p95 ms |
| --- | ---: | ---: |
| Canonical before | 7.667712 | 7.995392 |
| Seed | 6.553600 | 6.881280 |
| Canonical after | 7.733248 | 7.995392 |

Measured whole-GPU reduction14.5299..15.2542% against both controls in THIS pose.
Seed pass.065536ms; Trace.458752ms versus canonical1.572864ms. Scope is warm
submitted GPU cost, NOT foreground FPS or startup. GPU clocks were not locked;
the return control constrains but does not eliminate drift. Scene solar clock
can advance between series; active series dt is frozen. No byte-identical full
workload certificate. Rounded HDR meter stayed.411; not full pixel/HDR equality,
mountain/grazing/actor/moving camera/native or public acceptance.

`tools/analyze-primary-burst-series.mjs` verifies series completion, epoch order,
primary mode/pose/source identity, Solar selection,120-sample pass families and
whole-frame timestamps, then computes bracket reductions. Regression tests use
these raw reports, reject the first atmosphere-mismatched series and corrupted
epochs/counts/source/mode. Run:

```text
node tools/analyze-primary-burst-series.mjs docs/evidence/primary-burst-epochs-2026-11-03/off-1.json docs/evidence/primary-burst-epochs-2026-11-03/on-2.json docs/evidence/primary-burst-epochs-2026-11-03/off-2.json <new-analysis.json>
```

Raw four series, analysis, stage hashes and final image/state archived under
docs/evidence/primary-burst-epochs-2026-11-03/. Seed re-enabled and existing tab
returned to menu; no burst or own test process intentionally left running.

## Acceptance Still Required

Use same-scene seed ON/OFF/ON after preparation settles. Require completed240
frames, stable primary/Solar selections, nontruncated whole-encoder timestamps
and adequate current-epoch samples. Compare full frame, not seed/Trace alone.
Warmup/order/clock uncertainty, displayed image/HDR, source root agreement,
moving-view reuse, native parity and original goal remain separate gates.
The fixed-pose warm cost gate above is now complete; do not repeat unchanged
timing. NEXT canonical field/root/image agreement and bounded current-view reuse
before any ordinary/public admission. Shader startup remains unresolved.
