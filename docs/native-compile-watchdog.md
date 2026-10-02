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
