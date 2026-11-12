# Fixed Slot Compile Preflight

OFF compile-only tool: `tools/atmosphere-fixed-slot-compile.mjs`.
Actual frozen `buildAtmosphereFixedSlotStages` builds gather/query/resolve from
pinned atmosphere SHA256
`2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5`.

One owned Dawn D3D12 child PID27440 exited0 in90284.8084ms, no deadline expiry.
Terminal session34789 closed. Evidence:
`.air-agents/atmosphere-fixed-slot-compile-20261112/` contains owner/logs,
canonical source, all generated stages, full shader diagnostics, per-stage compile
records and report. RTX3060Ti/driver32.0.16.2114; no shader/validation/device errors.
Device limits:8 storage textures and8 storage buffers per stage. No buffers or
textures allocated, no dispatch/submission; device explicitly destroyed.

Pipeline API wall times: gather11688.3441ms, query3709.3134ms,
resolve58911.3838ms. Corresponding module/diagnostic times:
16.5684/10.9299/14.3782ms. These are single-order cache-uncontrolled preparation
times, NOT GPU execution, FPS, cold-start or performance acceptance.

Auto layouts only: this does NOT establish explicit-RHI layout compatibility,
gather/query/resolve binding/dispatch correctness, HDR equality, fallback behavior,
or application activation. Candidate remains OFF. No commit.

```text
node --test tests/atmosphere-fixed-slot-compile.test.mjs
node tools/atmosphere-fixed-slot-compile.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js NEW_OUTPUT_DIRECTORY
```

Two focused tests pass: pinned actual factory stages/entrypoints/packed attempts
contract, source drift rejection, and compile-only owned deadline admission.

Coordinator retained all raw source/diagnostics/report/owner artifacts under
docs/evidence/atmosphere-fixed-slot-compile-20261112. The59s resolve API operation
FAILS the desired quick-start target; no shader/default activation follows.
