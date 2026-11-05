# Browser Compiler CPU Attribution

## Result

The unchanged captured `specularSolarLighting` WGSL took 20.600 ms for module
validation and 30163.5 ms for pipeline creation in the existing NVIDIA/Ampere
Chrome GPU process. This is diagnostic evidence, not a renderer optimization,
cold-cache comparison or FPS improvement. No production shader/default changed.

The 45-second PSS series contains 222 snapshots. Of these, 114 CPU-delta
intervals lie wholly inside pipeline creation: 23197.402 ms observed span,
23.46875 seconds process CPU across all threads. Active-thread instruction-module
observations: dxcompiler.dll 100, ntdll.dll 38, KERNEL32.DLL 2. These are NOT
CPU-time percentages. The first 45.598 ms and final 6921 ms of the API phase are
not attributed. Parked threads and other GPU-process work remain possible.

The measured series used a single module inventory: its module labels are
provisional. Do not relabel it as the subsequently hardened implementation.
Matching endpoint module inventories now reject unstable mappings, but cannot
exclude unload/reload ABA. No call stacks or exact LLVM passes were resolved.
This changes the next investigation from API timing alone to observed DXC work;
it does not prove exclusive DXC ownership of the entire 30-second delay.

## Implementation And Reproduction

- `tools/windows-pss-preflight.cs`: native AMD64 PSS thread-context snapshots,
  explicit process handle QUERY_INFORMATION only, no VA clone/memory dump,
  manual suspension, privilege change or kernel trace. Creation identity is
  checked on the acquired handle. Marker, snapshot and process have nested
  cleanup; context pointers are consumed before marker advancement/free.
- `tools/windows-pss-preflight.ps1`: admits an existing Chrome GPU process only,
  binds PID/creation/role, refuses output overwrite, caps duration and cadence.
  Run `pwsh -File tools/windows-pss-preflight.ps1 -SelfTest -Output <new-absolute-json>`
  first. Actual capture uses `-TargetId <gpu-pid> -DurationSeconds 45`.
- `tools/stage-pipeline-cpu-qa.mjs`: extracts exact source, entry and captured
  binding layouts from pinned original frame217. Accepts absolute capture and
  new private `tests/pipeline-cpu-qa-*` output paths. The page requires an
  explicit button, performs compilation only, and retires its device even on
  error-scope rejection; no dispatch, queue submission or RAF.
- `tools/analyze-pipeline-cpu-overlap.mjs`: CPU JSON, API JSON, original capture,
  new output (all absolute). Independently reconstructs source/layout identity,
  validates clocks/counters and excludes boundary-crossing intervals. Reanalysis
  after hardening reproduced the retained analysis exactly without another GPU
  compile. The external 433945096-byte original capture is still required by
  these CLIs; source alone is not the full binding-layout provenance.

Original capture SHA-256:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
WGSL SHA-256:
`c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f`.

## Evidence And Acceptance

Retained under `docs/evidence/windows-pss-*-20261105.*`: raw CPU/API reports,
staging layouts, derived analysis, screenshot, DXC file metadata, exact original
capture-tool source capsule and retention hashes. The capsule preserves the
PRE-hardening code actually used for the measured compilation. Current sources
are not a substitute for that provenance. No executable was uploaded.

Final hardened self-control: owned busy-thread identity, positive CPU delta,
9 active/nonparked-heuristic observations, worker stopped, all cleanup results
successful. Final existing-Chrome one-second control: 5 snapshots, maximum
whole-probe wall 19.6771 ms. Existing output and non-GPU own-process controls
refused without output mutation. Snapshot overhead is a soft bound, not an
OS-call cancellation guarantee.

Independent Codex reviewer checked SDK26100 ABI, ownership, identity races,
cleanup and witness admission; reported no remaining actionable source defects
after fixes, without independently rerunning runtime controls. Cursor breaker
remains in force; no paid retry. Full Node suite: 3532 pass, 55 skip, 0 fail,
64.580 seconds. Focused five tests passed again after reanalysis. No native or
application build, visual fix, new production deployment or FPS acceptance is
claimed. Browser returned to the existing public menu; no new app/server/tab.

## Primary References

[PssCaptureSnapshot](https://learn.microsoft.com/en-us/windows/win32/api/processsnapshot/nf-processsnapshot-psscapturesnapshot),
[thread entry](https://learn.microsoft.com/en-us/windows/win32/api/processsnapshot/ns-processsnapshot-pss_thread_entry),
[snapshot ownership](https://learn.microsoft.com/en-us/windows/win32/api/processsnapshot/nf-processsnapshot-pssfreesnapshot).
WPR requires privileges unavailable to this process; no WPR session was started.
Nsight installation consent remains unanswered: do not install, accept its
license or change GPU profiling/security permissions without approval.
