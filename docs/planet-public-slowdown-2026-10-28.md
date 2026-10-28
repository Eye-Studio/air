# Public Planet slowdown investigation

User reports a large Planet slowdown after today's deployment on a DIFFERENT
computer; Lab remains fine. Our native benchmark GPU load cannot explain that
remote-machine report. Coordinator stopped its own native scene and later
closed the completed reference app to isolate local browser reproduction.

Public build-info and remote main both report
9f78af7af76e52a739c612b1112abd0b9ea558c3, built13:33:25.537Z. The later native
progressive-Glass and indexed-base workbranch candidates are NOT deployed.

Existing Chrome tab1570324372 reproduced Planet~14..18FPS while reflections
were compiling, and~14..15FPS after atmosphere AND reflections became ready.
Terrain is resident/Jolt/waits0, single actor point field, camera-point=none,
four installed NASA500m photo layers. No captured ERROR. Retained AX/logs:
`evidence/planet-public-slowdown-2026-10-28/`. These are visible HUD observations,
not GPU pass timings or a precise regression attribution. Early compile-time
CPU contention must be distinguished from the later ready state.

## Source Evidence And Limits

Lab specialization excludes global terrain; Planet includes a field marcher
with up to1024steps for point-enabled packets. Body-distance queries are also
used by solar visibility, atmospheric quadrature and secondary rays. The1024
ceiling predates today (git blame09aaf7b53/2026-10-27); do not call it a newly
introduced28October change without checking actual data/activation changes.
Today's CPU view-query192->256 change is an IO-demand helper budget, NOT the
GPU marcher iteration count. The tip seam fix changes longitude wrapping,
not a new sky reflection feature. It still needs runtime-cost comparison
before being ruled out as a compiler/code-generation regression.

Cursor read-only audit planet-public-regression-20261028-v1-bcbe3dbe completed
166.691s/exit0/no edits. Its git commands were blocked, so commit claims came
from docs rather than fresh diffs. Its dual-camera residency hypothesis does
NOT match this reproduction's camera-point=none. Treat that as an unconfirmed
alternative, not the established cause. Photo lookup vs root/atmosphere cost
also remains unmeasured.

## Live Measurement

After the uninstrumented page reached full-ready, coordinator returned to menu
and reused SAME Chrome tab for
`https://airengine.tech/ground/?scene=earth&framePerf=1&gpuPassPerf=1`.
The SAME page subsequently reached atmosphere=ready and
reflections=ready/idle/idle. Retained full HUD:
`evidence/planet-public-slowdown-2026-10-28/public-earth-full-ready-gpu-ax.txt`.
One observed120frame rolling window: GPU frame125.40ms, atmosphere92.80ms,
direct tiled transport25.23ms, primary trace5.28ms, output1.25ms; CPU9.50ms.
The page reported visibility=visible but focus=false and background skips.
These are actual asynchronous GPU group timestamps, NOT a foreground FPS
benchmark or a measurement of the user's remote machine. The full-ready
sample confirms atmosphere dominates this reproduction even after compilation.
The second saved rolling window can vary from the transcribed window above.

Source inspection finds12 atmospheric view samples each requesting exact
body/terrain solar visibility in opticalDepthToSun. This is a plausible hot
query, not yet an isolated measured root cause. Explicit local DEM patches
remain uploaded alongside global relief; an inner-sphere shortcut must NOT
ignore their footprint masking/valleys. Keep the exact fallback until a
conservative proof and GPU equivalence controls exist.

Next: isolate solar-query cost and compare a conservative visibility broad
phase, then foreground measurements and bounded deployment bisection. No new
render fix, rollback, production deployment or exact culprit identified yet.
User cannot supply a remote-device diagnostics screenshot right now; continue
the local repro instead of repeating the request.
