# Local-Shadow Execution Attribution

This follows the retained all-method P95 failures, not a source-text retry.
Installed Nsight2026.3.1 captured the actual full Lab RHI at method2/pose1,
generic reference and02eb36aaa candidate alternating on the same device.
Only the opt-in QA path adds backend/debug-group labels; default encoder identity
and shader/layout/resource arithmetic stay unchanged. No Chrome tabs were touched.

## Guard And Capture

Shared AirOwnedProfilerJob was extracted byte-identically from the prior sky
launcher. Atomic owned creation, inherited-handle list, kill-on-close and6GiB cap
are unchanged; old launcher dot-sources it.31focused guard/label tests PASS,
PowerShell AST PASS. No runtime/driver/security/counter/clock policy changes.
New launcher keeps120s wall/free4GiB/output256MiB polling caps. Final independent
terminate/wait/close cleanup hardening postdates the capture; do not present it
as already exercised by that run.

Actual owned profiler8268, target2404, terminal0 in26.320s, no guard/cleanup errors.
Both handles absent afterward. Same pinned Microsoft-signed adjacent PIX runtime
SHA81adcfd8253c3489be720da7e30f16004dc9a1f02a8b418c6c3aef4993032e6d was
observed LOADED in target2404, not just present on disk. Capture starts after15s,
12submits/100ms, PC sampling4096, unaltered clocks/debug layer, no screenshot.
Exports contain108events/regimes and14unique labels, including six actual
Specular ranges for EACH owner in the intended method2/pose1 loop.

Nsight auto-terminates its target after exporting the trace. Consequently there
is profile-ready metadata but NO final profile-report/finalRHI cleanup/image
acceptance report. OS process closure is not explicit per-resource RHI teardown.
Instrumented timing is not ordinary P95/FPS and does not waive earlier failures.

## Observations And Limits

Six-record unweighted arithmetic means, no duration weighting:

| Specular Metric | Reference | Candidate |
| --- | ---: | ---: |
| Instrumented range ms | 1.418448 | 1.418073 |
| SM % sustained peak | 15.4012 | 15.4609 |
| DRAM % sustained peak | 30.4556 | 29.8087 |
| L1/TEX long scoreboard sampled warps/cycle | 5.73749 | 6.06985 |
| No-instruction sampled warps/cycle | 0.30540 | 0.25203 |

Scoreboard values are NOT percentages, additive time shares or occupancy. The
change motivates inspection of dependent memory access/scheduling, but does NOT
prove a DRAM bandwidth roof, register spills, causal source location or a P95
fix. Register/occupancy/SASS-to-source association is still missing. Next inspect
the retained shader pipelines/source-PC mapping, not another unchanged capture
or a source-only rewrite based on these aggregate numbers.

Raw exports/module WGSL/guard/ready metadata and negative verifier tests:
docs/evidence/local-shadow-nsight-20261111, archive372471B
SHA c0868bb05924f1eedacd720fab44fef6473d079e9fe9d8fcb3a0b10e7f313b56.
Local proprietary trace45274640B SHA
8b4d3ccadc8b8197685eb2bbd5526a327a4b69496fc638bc4381dfad6ed3afc9
is under .air-agents/local-shadow-nsight-20261111/trace. Receipt pins it; not
committed. Verifier requires both real role ranges, fixed loaded DLL/pid and
explicit units/nonacceptance; it rejects missing-owner/runtime mutations.

Reproduce the diagnostic ONLY if a new question needs it:
native/tools/profile-local-shadow.ps1 with SourceRoot, DawnModule and a fresh
OutputDirectory. Do not replay this successful capture merely to seek nicer
numbers. Candidate/default/production remain unchanged; full goal stays active.
