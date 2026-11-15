# Live Rocket Startup Observation

This is an unresolved startup/performance observation, not an accepted fix.
The existing authorized QA tab loaded Rocket on source HTTPS4196. Terrain was
resident and Jolt owned its geographic mesh; a prior generic fetch error was
not reproduced for terrain in this launch. Console retained FBX and fine-relief
fetch failures at the launch boundary, so asset loading is not generally cleared.

The downloaded CPU diagnostic was sanitized to renderer/performance fields in
`docs/evidence/rocket-live-startup-20261116.json`; UI settings, page URLs and
asset lists were excluded. It records 788x559 rendering to1577x1119, scale2,
single-point-v3 active and point-pair-v3-v4 queued. Core was still compiling.

106 GPU samples: median65.634304ms, p9567.321856ms. RAF median1004.30ms,
p951009.475ms despite visible/focused flags and no application throttle skips.
DOM pass observations during this same startup: trace43.58ms/output16.32ms.
Neither the RAF gap nor GPU cost is a certified steady-state result: this was
the progressive GBuffer preview, not the completed lighting graph. No claim is
made about OS occlusion, clocks, driver scheduling or another application's load.

Compilation API receipts distinguish the blocker: traceMain94,704chars took
4782.4ms; directMain73,073chars took12935.9ms; atmosphereMain66,888chars took
11987.5ms. Another directMain87,397chars remained pending in the saved snapshot.
These durations include host API waiting, not isolated compiler CPU time.
The pair-relief request waited for active-image, not terrain download.

The diagnostics download succeeded in Downloads, although its browser event
wait timed out and the UI session reset. Reattaching the same tab then returned
Debugger unattached twice. The tab was not closed/restarted or returned to menu;
other tabs were untouched. No new GPU process was started.

Next: identify the87,397-character direct variant and split its expensive
transport responsibilities, then measure the completed graph in this same view.
Do not repeat unchanged bound microbenchmarks or equate preview cost with final
FPS. Source review independently confirmed existing global outer-shell rejection
in global-relief.js; no duplicate sphere-admission candidate is warranted.

Follow-up instrumentation: Pro leaf compilation now passes its actual passId as
diagnosticStageId. Observed compute-pipeline receipts include stageId when the
value is a bounded ASCII identifier. It is deliberately excluded from pipeline
cache identity and shader code. Module receipts remain shared and unlabelled.
The old saved receipt cannot be retroactively assigned a stage. This source
change still requires a new live receipt before naming the pending variant.
41 focused tests cover observation, cache sharing and host forwarding; no GPU
speedup or shorter compilation is claimed by adding the diagnostic field.
