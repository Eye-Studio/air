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
world algorithm or native implementation. The long scene delay has NOT yet
been causally attributed solely to timers; ordinary post-change imagery must
still be checked before claiming that delay fixed.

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
Ordinary post-change scene and public deployment are still OPEN. Active CI
40608280707 remains d26731c4, not this workbranch candidate; do not restart it.
