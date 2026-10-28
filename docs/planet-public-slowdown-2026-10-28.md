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
New boot is live. Do not reload/cancel it because a shader takes a long time.
Next: visible foreground120frame CPU/GPU pass medians after full readiness,
then bounded control/bisection of deployed terrain/atmosphere changes. No new
render fix, rollback, production deployment or exact culprit identified yet.
User cannot supply a remote-device diagnostics screenshot right now; continue
the local repro instead of repeating the request.
