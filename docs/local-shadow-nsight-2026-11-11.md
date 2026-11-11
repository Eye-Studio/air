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

## Pipeline-Level Follow-Up Protocol

Computer Use could not expose an Nsight window after one hidden launch and one
supported launch/reselection. Both owned UI processes were closed by exact PID;
no browser/security/desktop automation fallback or guessed handles used. This
does not block CLI diagnostics or justify a blind shader change.

New PipelineLabels diagnostic adds nested pass-encoder ranges for each ACTUAL
compute pipeline object. Device creation records pipeline id -> exact shader
SHA/entrypoint/constants, and saves that mapping before readiness/capture.
The data is not inferred from an empty pipeline.label. Shader/source/dispatch
arithmetic stays identical. This answers which constituent Specular stage
accounts for scoreboard samples; it is a changed instrumentation question,
not a retry of the prior aggregate or uninstrumented P95 gate. Source-PC/SASS
association may still be absent. Same capture/clock/ownership caps retained.

## Actual Pipeline-Level Result

Profiler22700/target10356 terminal0/25.606s, no guard/cleanup errors. Six outer
Specular ranges/role and24child ranges per stage/role (fourtiles x sixframes).
648ordered event/counter records join by exact full label; no positional guess
without label validation. Pipeline manifest authenticates exact moduleSHA,
entrypoint and constants. Entry body identifies prepare/expand/local/solar/
compose; it does not claim source-PC/SASS mapping.

| Child Stage | Reference ms/frame | Candidate ms/frame | Pipeline Objects |
| --- | ---: | ---: | --- |
| Prepare | .215989 | .215259 | Same p8 |
| Expand | .225456 | .223237 | Same p10 |
| Local lighting | .665888 | .674704 | p12 / p23 |
| Solar | .126864 | .129211 | Same p14 |
| Compose | .182341 | .181973 | Same p15 |

These are instrumented child-duration sums divided by six frames, not ordinary
frame times. Do not add parent and child durations. Local lighting is the largest
individual constituent, not proof that its source caused prior P95 tails.
Crucially SAME expand pipeline p10 has different scoreboard unweighted means
6.51523 vs7.24318warps/cycle. Candidate/reference use distinct RHI buffers;
cache/resource/context effects remain possible. This is not proof of a particular
cause, but aggregate counters cannot be attributed solely to changed shader text.

Next controlled QA should reuse ONE actual RHI and SAME physical resources,
swapping only the two affected Direct/Specular local pipelines, preserving all
methods/poses/ABBAAB84samples and the original exact-image/medianANDP95<=1.05
gates. Prior two-owner failures stay failed, not waived. This improves causal
control; it must not relax thresholds or narrow the states. No more unchanged
captures are needed for this question.

Archive624476B SHAb7424e96fbaaf53026ca09b81018d9fcb720ff51b4a32b78375e8fec48b806e2
at docs/evidence/local-shadow-pipeline-nsight-20261111; local trace45081706B
SHAe8b509e9f6824aeb25021a335eb1ddf634c6632edc70d9957be948cbb26ae1d7.
Verifier checks both owner witnesses, loaded PIX/pid, actual module hashes,
entry classification, unchanged-stage identity and exact event/counter labels.
Negative source and ordering controls reject. No source-PC/register/occupancy
or P95 acceptance, no default activation/deployment. Target auto-terminated as
before; final RHI resource/image report is absent by design of this capture.
