# Shared GPU Skinning Numerical Acceptance

Coordinator probe native/src/bin/character-skinning-probe.rs executes the actual
shared WGSL under wgpu24/Vulkan, four bindings (0/1 storage-read,2 uniform,
3 storage-write). Each case supplies three packed u32 input arrays, expected
finite f32 output and dispatch dimensions. Output starts NaN-poisoned and has
16 suffix guard words. Every expected output must be written, finite and within
explicit absolute/relative tolerance; suffix must remain bitwise poisoned.
Pipeline and dispatch validation errors reject independently of numerical output.
This probe is not game physics, host integration, animation parity or FPS proof.

Feature numerical-probes makes serde/serde_json optional and gates this binary;
normal application features unchanged. Cargo.lock pins added serialization deps.
Validated: cargo check --offline --no-default-features --features numerical-probes
--manifest-path native/Cargo.toml --bin character-skinning-probe PASS.
Initial no-feature check failed missingserde; optional feature corrected, not GPU
evidence. Actual candidate dispatch and build executable remain next acceptance.

## Worker Admission Review

Cursor31591fb8 completed165s, four allowed files/no violations, snapshotabeeb9fc.
Kernel/packet remain ONLY in selected ignored .air-agents/worktrees sameid;
not integrated. Do not describe worker completion/Node tests as GPU acceptance.

Coordinator found these required corrections:
- Default packed thresholdMath.fround(1e-4) is BELOW CPU threshold1e-4.
  Weight0.00009999999747378752 is skipped by CPU, included by candidate GPU.
  Preserve the exact active set for f32 weights (smallest f32 at/above CPU gate),
  including authored custom thresholds, before claiming animation equivalence.
- skinNormalize falls back to length(n), which also overflows/underflows in f32;
  then length1 can return non-unit huge/tiny normal. Use stable scaled norm and
  explicit zero behavior. Matrix finite inputs alone do not prove finite blends.
- Static indices are checked against boneCapacity, not frame boneCount; dispatch
  validation accepts matching capacities with active referenced index beyond
  boneCount, and kernel silently skips it. Reject invalid active bone references
  before upload/dispatch, never silently lose contributions or renormalize.
- Packer has no finite-arithmetic budget for accepted large weights/matrices;
  prove or reject dangerous blend/transform bounds before publishing GPU pose.

## Actual GPU Witnesses

Probe debug build completed24.70s. tools/character-skinning-fixture.mjs loads the
isolated candidate packet and computes expectations with production skinVertices,
NOT the worker's packed-ABI interpreter. Actual VulkanRTX3060Ti/NVIDIA617.14:
identity passes16words/exact0error with untouched output guards. Threshold fixture
compiles/pipelineREADY then FAIL word0 actual0.000025 expected0. Subsequent
normal-overflow FAILword4 actual1e20 expected1; active-bone FAILword8 actual0
expected-0.5. All four fixtures compile/pipelineREADY; guards pass in identity.
Reproduce each mode with fixture CLI then probe actual candidate WGSL. Fix before
integration. Tiny synthetic cases
are not full authored idle/run/jump or broad precision proof.
The missing finite-arithmetic guard remains a source-review finding.
Keep skeleton/feet/headlamp/raster/BVH/history agreement gates from
docs/character-gpu-pose-consumers-2026-10-10.md. No browser default change.
