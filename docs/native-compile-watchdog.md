# Bounded native Pro compilation

Use native/tools/measure-pro-compile.ps1 with an existing release TEST binary
(the hashed gl_native-*.exe under the ignored target's release/deps). This is
not the ordinary application executable. See docs/pro-compile-isolation.md for
building the ignored production-pipeline test. Do not overlap GPU compile jobs.

```powershell
powershell -NoProfile -File native/tools/measure-pro-compile.ps1 `
  -TestExecutable .air-agents/release-target/release/deps/gl_native-<hash>.exe `
  -Pass glass -OutputDirectory .air-agents/glass-compile-<fresh-id>
```

The script selects exactly one production pass, preserves the caller's pass
environment variable, starts a hidden test process and records stdout/stderr,
elapsed time, process working set/private bytes and system free memory. It
stops only its own Process when wall time120s, working set6144MiB, or free
physical memory4096MiB bounds are crossed. Samples are best effort, not a hard
OS memory quota: a compiler can allocate substantially between polls. The
threshold flags can be reduced for a busy host. Never raise them just to force
acceptance while the system approaches exhaustion.

Output directories must be fresh. report.json outcome is passed only when
exit code is zero AND the exact selected single-pass success marker AND the
one-test passing result are present. Zero selected tests cannot pass. A
limit-stopped outcome exits1 and is not compilation acceptance. Logs and
report are retained. A stale executable measures its embedded source, not
current working-tree shaders; record source revision/build provenance.

## Evidence, 2026-10-02

Before shader folding, real RTX3060Ti/Vulkan/NVIDIA617.14 glass module creation
took0.012s, while pipeline compilation reached8056860672working-set bytes at
82.2seconds. The initial bounded diagnostic killed only its test process22380.
This reproduces excessive memory in the isolated glass backend pipeline; it
does not prove glass was the sole cause of the earlier full-scene timeout.

The reusable script subsequently passed the real trace test (cached pipeline
0.002s) and correctly stopped a glass test at the explicit1second time limit.
That trace timing is a cache-hit functional check, not a cold-start benchmark.
The original application was not restarted. No scene image/FPS acceptance is
implied by these compiler diagnostics.

## Rejected Trace Folding Experiment

Cursor read-only review glass-compile-review-20261002-h1-2f1bd2c5 completed
99.361s without writes; it identified wall2/behind/reflection/miss trace sites
as a hypothesis. Edit job glass-trace-fold-20261002-h2-b314537c completed256.239s,
two allowed files/no violations. Baseline hashes checked before integration.
The candidate folded wall2/behind/reflection through one dynamic stage loop;
lighting rules/sample counts were preserved by source review and seven JS
policy tests, not by a rendered comparison. Naga/test release build succeeded
in2m15s, and456JS tests passed/no skips.

Real isolated glass candidate test PID9744 was stopped by the reusable guard:
72.788s elapsed, peak sampled working set6483742720bytes, private7131758592bytes.
Module creation0.012s; no pipeline completion. This is NOT evidence of an
improvement; both old and candidate crossed memory limits, different sampling
cadence/threshold overshoot prevent interpreting their timing as a speed ratio.
No scene/FPS acceptance. Coordinator restored exact pre-experiment shader and
test contents using the verified untouched review snapshot. No candidate source
is retained in the primary tree; the test executable still embeds the rejected
candidate and MUST be rebuilt before another current-source GPU test.

Next investigate nested scene/shadow loop expansion through smaller isolated
compiler experiments; preserve physical/ray accuracy. Do not retry this folded
candidate or full warmup unchanged. Normal application13136 remained untouched.
Logs: .air-agents/pro-glass-folded-20261002-h2/{stdout.log,stderr.log,report.json}.
