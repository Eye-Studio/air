# Planet Photo Compositor Task Scheduling

## Runtime Finding

Actual local1c8795cf Earth renderer at camera27.9881/86.925, datum12000m,
actor55.74/37.62 reached camera GLO30 active, actor Jolt mesh/waits0, atmosphere
and base reflections ready. The screenshot shows continuous mountain relief,
not an added floating plane. Detailed WorldCover status nevertheless remained
loading through402scene frames at approximately1Hz; the image is gray/soft and
FAILS final photographic quality acceptance. Errors were empty. A real first
new WorldCover12/6073/1410 PNG291054B was prepared at01:10:09Z. Backend asset
readiness alone did not establish browser atlas publication.

This run used qa=planet-space, so forced reflection warmup preceded first
frame. Actual glassPrepare158.227s/glassSolarLighting140.898s and
specularSolarLighting132.352s are recorded; they are not ordinary startup or
source acquisition latency. After compilation finished, exited cleanly to
menu before staging another page in the SAME tab. No server/native restart.

## Implementation

`env/browser/planet-detail-imagery.mjs` previously awaited a nested zero-delay
timer for each16-row batch:64timers per1024-square atlas. Such timers may be
clamped, independent of network/GPU speed. It now delegates to the existing
browser host `EngineBootProgress.yieldTask`, which uses scheduler.yield or
MessageChannel, with its old timer fallback only when no host exists. This
reuses the tested host task primitive rather than introducing a second queue.

The batch size, geographic composition, source pixels, atlas/mip contracts,
serialized publication and cancellation checks are unchanged. Scheduler
rejections propagate as publication errors; do not poison a provider or hide
the error by retrying a timer. This is browser host scheduling, not a new shared
world algorithm or native implementation. The long scene delay has NOT been
causally attributed solely to timers. The successor ordinary image below proves
publication, not a controlled latency A/B.

## Checks

Three new tests failed on the old implementation (timer path used despite host
scheduler). Four final controls pass: task route, pixel equality against the
whole-image pure compositor, camera cancellation/no late bitmap, exact scheduler
error, plus standalone timer fallback. Focused48PASS including real host
MessageChannel/task tests and publication lifecycle. Full Node/Naga2231total,
2230PASS/1skip/0fail54.789s. Final module-only esbuild936150B PASS.

Exact staged production source and host scheduler ran in the same browser GPU
fixture:384host task yields for six photo atlas publications, total5168.3ms
including IO/composition/GPU tests. Real four-photo controlled failure/recovery
still passes:5metadata requests/4PNG downloads/4ready, no first-image refetch,
64samples/192channels/maxerror0.0014644, static post0of256differences,
errors[]. This is NOT an old/new timing comparison, isolated composition cost,
ordinary scene/network throughput, native parity or frame-FPS result.

Evidence: `docs/evidence/planet-compositor-task-2026-10-28/` contains the
pre-change scene image/AX/compiler logs and post-change controlled GPU AX/errors.
Ordinary successor publication is recorded below; final quality/public gates
remain OPEN. Active CI
40608280707 remains d26731c4, not this workbranch candidate; do not restart it.

Source8035b1a0 committed/pushed to workbranch; normal build tool completed126.1s
at01:21:52Z, app521be6c66a/module89ece52688, dirty due parked experiments. Same
tab now runs ordinary scene=earth (no qa) at the same actor/view coordinates.
At01:23Z core passes were still compiling, before any photo publication; do
not replace that pending gate with fixture timings. Existing first Himalayas
asset verifies512square/291054B/SHAa5b22c9ae45e93aa35175d5aa32bd1ff5c7887f8c7e622314e5afc0f02b687e3,
152926covered pixels; asset availability is not ordinary browser installation.

Successor ordinary scene subsequently EXECUTED at the same coordinates. Camera
GLO30 active, Moscow Jolt mesh/waits0 retained, atmosphere ready. By55observed
scene frames the installed atlas reported WorldCover/LOD12/9.54m N-S/four real
prepared layers. Screenshot visibly shows photographic mountain/snow features
on the continuous existing radial surface, no extra floating plane. Errors[].
Files `himalayas-after-ax.txt`, `himalayas-after.png`, `himalayas-after-errors.json`.
At capture base reflections were STILL compiling; preserve the live compiler.

This view has one warm first asset from the previous failed run; other source
preparation/data/HTTP caches also differ. Therefore55frames is NOT a controlled
cold-load comparison with the preceding402frames. Automated~1Hz scheduling and
GPU~99ms at mixed readiness are NOT a foreground FPS result or speedup claim.
Soft source/nodata patches remain visible: final photographic quality FAILS.
This establishes ordinary geographic installation outside previous regions,
not whole-planet fine coverage, native parity, public delivery or final quality.
