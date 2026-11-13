# Rocket profiler startup qualification: no steady trace yet

Three owned diagnostic attempts, not three engine fixes. No browser tab,
driver/counter/security setting or root dist/server was changed.

1. Detached launch: target18272 remained alive with about4.28CPU seconds and
   581689344B working set, no profile-ready receipt. Coordinator verified exact
   launcher17288 command line and terminated it; kill-on-close Job removed its
   target. All owned PIDs were absent afterward. This is not a proven shader
   deadlock. coordinator-abort.json records the intentional stop, not success.
2. Early separate attach: target2888/profiler exited before readiness; CLI said
   `Attach failed: Cannot find process`. Guard terminal3.128s, cleanupErrors=[].
   Do not retry the detached/manual-attach protocol unchanged.
3. Direct launch: profiler5264/target23492 reached ready core/reflections,
   point-pair-v3-v4 packet and8 fenced warm frames at fixed Sun0/horizon.
   JS queue.submit count9 is not a native-submit or steady-phase certificate.
   Loaded Microsoft PIX runtime hash matched81adcf...e6d. The original shared
   480s wall cap stopped the owned tree at480.301s, cleanupErrors=[]. Both PIDs
   absent afterward. No trace export exists; no GPU cost/counter/FPS claim.

Direct-run pipeline operation durations under Nsight (not cold-cache proof,
isolated compiler CPU time or ordinary browser startup):

| Pipeline | API operation seconds |
| --- | ---: |
| trace | 7.335 |
| directPrepare | 24.003 |
| atmosphere | 20.320 |
| directLighting | 146.032 |
| directSolarVisibility | 13.117 |
| specularLighting | 155.374 |
| specularSolarLighting | 69.967 |

The ready receipt's per-pipeline preparationSnapshot retains exact intervals.
Factory/tool snapshots are retained; this attempt does not provide actual
driver shader disassembly, per-source machine attribution or a rendered image.

## Corrected protocol, not yet hardware-executed

native/tools/profile-rocket-atmosphere.ps1 now separates preparation480s from
capture/export90s with total570s, same owned6GiB Job/free4GiB/output256MiB limits.
Runtime PowerShell cap tests cover each boundary and export after slow startup.
The QA steady loop allows45s/300frames, not the prior15s. These are diagnostic
lifecycle fixes; no shading, terrain field, scene detail or production settings
change. An exported RocketCapture/steady/pro-atmosphere marker remains mandatory.
Native skip100 is a capture heuristic, never a phase/ownership proof.

Archive docs/evidence/rocket-profiler-startup-20261113/capture.zip:22388345B,
SHA256f44a4f5d28edc992807b8b03c08d646f208f1b9680f8ef4c8ea15aea362c2954.
Contains all three attempts, logs/receipts and executed runner snapshots. The
subsequent split caps and45s-loop are not qualified by the earlier GPU run.

Official launch/attach contract:
https://docs.nvidia.com/nsight-graphics/UserGuide/launch-application-overview.html
