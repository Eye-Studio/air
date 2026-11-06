# Dawn Sky Hardware Capture

## Result And Limits

Two real Nsight D3D12 captures of the current standalone Dawn sky diagnostic
completed and exported, not the historical native Vulkan shaders. Neither export
contains named regime records: GPUTRACE_REGIMES has264columns and0data rows;
D3DPERF_EVENTS contains only its header. Whole-capture counters and anonymous
shader hashes exist, but cannot identify which pass caused a stall. Do not use
them as per-kernel occupancy, register pressure, bottleneck or FPS evidence.

| Run | Wall Seconds | Trace Bytes | Trace SHA-256 |
| --- | ---: | ---: | --- |
| Initial labels | 34.881 | 16843934 | d9cec85df6467133cca00ae5e9796b67c2125bd2dd54e8405141b5d4bfd46ab9 |
| Backend labels + local PIX PATH | 25.965 | 13368670 | f7ca38567e4cf06ca2bfc0e15c18ef68ebc0901fc8c4944fb850057717d22064 |

Both profiler exits0; both target QA reports ok=true/errors=[], and independent
verifySkyCompactReadback checked52raw artifacts per run:65536records/5087sky,
5088first/61044volume queries,80/954indirect groups, all four negative controls.
Color hash stays02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d.
These are fixed-fixture numerical checks, NOT ordinary browser/native/Metal
acceptance. Instrumented timings are not the uninstrumented A/B cost gate.
The failed cost gate in sky-query-compaction-2026-11-06.md remains unchanged.

Raw local roots are .air-agents/nsight-dawn-sky-20261106 and
.air-agents/nsight-dawn-sky-labels-20261106. Traces/readback buffers remain local.
Small lossless frame/regime exports, guard receipts and QA reports are retained
under docs/evidence/nsight-dawn-sky-20261106; label-run files use labels- prefix.
No proprietary trace is needed to confirm the retained regime export is empty.

## Marker Investigation

tools/sky-query-color-dawn-qa.mjs labels shader modules, pipelines, encoders and
all compute passes; encoder debug groups surround each graph. Optional sixth
argument --backend-labels enables ONLY use_user_defined_labels_in_backend.
Default Dawn configuration remains backend=d3d12. The report records this mode;
no shader arithmetic, source optimization or validation policy changes.

Dawn documents that debug markers can silently become no-ops without backend
support, and D3D12 uses PIX Event Runtime:
[debug markers](https://dawn.googlesource.com/dawn/+/refs/heads/main/docs/dawn/debug_markers.md).
Object-label forwarding is separately documented in
[Dawn debugging](https://dawn.googlesource.com/dawn/+/refs/heads/main/docs/dawn/debugging.md).
These explain a possible missing-attribution path, not a proven cause for this
installed dawn.node build. Neither its win32-x64 directory, node.exe directory,
nor existing PATH contained WinPixEventRuntime.dll at inspection.

For the second capture only, a process-local PATH prepended the isolated official
NuGet WinPixEventRuntime1.0.240308001 directory. Global PATH, node installation
and the Dawn package were NOT modified. Microsoft Authenticode status=Valid;
DLL SHA81adcfd8253c3489be720da7e30f16004dc9a1f02a8b418c6c3aef4993032e6d,
package SHA726acc93d6968e2146261a1e415521747d50ad69894c2b42b5d0d4c29fd66ec4.
Its presence in PATH does NOT prove that Dawn loaded it. Named records remain
absent. Do not repeat this configuration unchanged or claim marker recovery.
Next attribution must verify actual runtime loading/backend marker support or
use generated-code/pipeline identity rather than guessing from global counters.

Installed Nsight UI was opened once; file-dialog focus/index handling prevented
verified opening of this trace. It was closed and its process absence checked.
No pipeline table or shader source was exported through that UI. Browser Use
remains unavailable, and no browser safety boundary was bypassed.

## Owned Diagnostic Launcher

native/tools/profile-dawn-sky.ps1 runs the installed Nsight2026.3.1 with original
capture/input pins from sky-query-compaction-2026-11-06.md and official isolated
webgpu0.6.2. Use its mandatory Capture, OriginalCapture, RayDump, DawnModule and
fresh OutputDirectory arguments; BackendLabels is an explicit optional switch.
Capture flags:100ms/12submits/start1,60s trace timeout, AmpereGA10x Top-Level
Triage, PC4096, unaltered clocks, no screenshot or debug-layer override.

Independent review found four launcher defects in the initial capture version:
post-start Job attachment race, unbounded managed stdout/stderr buffering,
skipped final caps and cleanup exceptions losing the report. The revised version
uses CreateProcess with an atomic Job-list attribute and suspended thread;
explicit inherited handle list redirects output straight to fresh disk files.
Only after Job ownership and another preflight does ResumeThread run. Aggregate
Job memory6GiB/kill-on-close;120s wall/free4GiB and256MiB output checks run before,
during and after execution. Output is polled500ms, NOT a hard filesystem quota.
Cleanup failures are independently retained, including report-write failures.
The successful second GPU capture exercised the revised launcher with no cleanup
errors. The initial capture must not be described as using the revised guard.

Verification: node --test tests/nsight-dawn-guard.test.mjs
tests/sky-query-qa-modes.test.mjs:13pass/0fail/0skip. Includes real CPU suspended
child/descendant ownership, x64 Job layout, argument quoting/policy and mocked
error/cap paths. No GPU job is launched by those tests.
Expanded regression run (guard, QA modes, Nsight regime/pipeline/source readers,
Dawn lifetime owner, compact readbacks and GPU batch owner):136pass/0fail/0skip.

No production source activation or deployment. Clock/counter/security/driver/TDR
settings were not changed. User restores the counter restriction separately.
