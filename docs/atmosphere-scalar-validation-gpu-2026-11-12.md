# Scalar Validator Negative Qualification

OFF validator-only fixture uses the actual `buildAtmosphereScalarValidationStage`
with the pinned original atmosphere source SHA256
`2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5`.
No scene resources, scalar intersection execution, consumer or application changes.
Auto layout binds only group2 binding0; groups0/1 are empty.

One owned child PID13564 exited0 in710.391ms, deadline not expired. Evidence:
`.air-agents/atmosphere-scalar-validation-gpu-20261112/` retains owner/logs,
original pinned WGSL, generated validator WGSL/diagnostics, report, and all15
96-byte input/output pairs. RTX3060Ti/D3D12 driver32.0.16.2114; no GPU errors;
30 buffers destroyed. Pipeline API wall56.833ms is not GPU execution time/FPS.

Each case uses a32-byte header and one64-byte record. Dispatch(2,2,2) deliberately
overruns X and duplicates Y/Z; guards must prevent extra increments/writes.
Finite -1,+12.5,+0,-0 accept. Wrong result bits, stale record/query epochs,
missing original/query readiness, zero header epoch, NaN and both infinities
reject exactly once. Count0 touches nothing; admitted3 with capacity1 clamps
and rejects exactly once. Every byte except the overflow counter stays exact.
Zero is a valid finite result, not a rejection condition.

Two CPU tests verify fixture offsets and comparator failure controls. Reproduce:

```text
node --test tests/atmosphere-scalar-validation-gpu.test.mjs
node tools/atmosphere-scalar-validation-gpu.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js NEW_OUTPUT_DIRECTORY
```

This validates synthetic result/readiness rejection only. It does not authenticate
ray/world provenance, qualify intersection arithmetic, full-frame/HDR equality,
performance, other backends or runtime activation. Original atmosphere WGSL is
retained as provenance, not separately compiled by this scene-free fixture.

Coordinator retained complete raw artifacts under
docs/evidence/atmosphere-scalar-validation-gpu-20261112. Independent offline test
rechecks all15 raw input/output pairs and every byte outside counteroffset4.
