# Shared GPU Skinning Numerical Acceptance

## Corrected Core Acceptance (Latest)

The corrected core is tracked in the selected perf-web-release checkout:
engine/character/gpu-skinning-packet.mjs and
shaders/compute/character-skinning.wgsl. It is NOT connected to gameplay,
raster, BVH or history and is NOT enabled by default. Worker completion is
historical; the coordinator reviewed/corrected the code without a paid retry.

Thresholds round upward to f32, preserving CPU double comparisons against f32
weights without renormalization. Normalization scales by max absolute component
before squaring, including exact zero behavior. Owned immutable static metadata
tracks max bind position/normal, positive influence sum and per-bone max weight.
Frame/dispatch preflight rejects active references beyond boneCount and bounds
every intermediate affine transform/blend to F32_MAX/64. This is conservative:
unused large bones may reject an otherwise safe pose. No unsafe input is silently
dropped to publish a partly valid pose. Standalone frame packing without a static
packet still requires validateCharacterGpuSkinDispatch before any GPU dispatch.
Metadata stays private; exposed arrays are copies.

Actual wgpu24/Vulkan RTX3060Ti/NVIDIA617.14 execution on 2026-10-10:
- identity, threshold, normal-overflow (1e20), normal-underflow (1e-20), zero-normal:
  PASS, each16 output words, exact agreement and untouched16 guard words.
- Full authored breathing-idle mesh:65,691 vertices /525,528 output words per pose.
  Idle fraction.37 max abs4.76837158203125e-7; running fraction.2 and jumping
  fraction.37 max abs7.152557373046875e-7. All PASS, every output finite/written,
  suffix guards untouched. CPU oracle uses original double model matrices;
  GPU packets explicitly pack f32. Absolute tolerance1e-5 and relative1e-6.
- Missing active bone: host rejects before fixture upload with
  'active skin index exceeds boneCount'; unit test also rejects at dispatch when
  standalone frame omitted staticPacket. Huge weighted intermediates reject.
- Negative control: old skin-threshold.json with incorrectly rounded uniform
  still FAILS GPU word0 (2.5e-5 vs0). Tolerance did not hide the original defect.
- Focused9 Node tests PASS; full1010 PASS/3 explicit GPU skips. Assembly11 and
  production build PASS; rustfmtcheck and probe rebuild PASS (graphics diagnostic).

Reproduce from selected checkout:
```powershell
node tools/character-skinning-fixture.mjs . .air-agents/fresh-idle.json authored-idle
native/target/debug/character-skinning-probe.exe shaders/compute/character-skinning.wgsl .air-agents/fresh-idle.json
node --test tests/character-gpu-skinning-packet.test.mjs
```
The fixture CLI refuses overwriting evidence. Other modes: threshold,
normal-overflow, normal-underflow, zero-normal, authored-running, authored-jumping.
JSON limit32MiB accommodates decimal expansion of full mesh; GPU buffers retain
their independent8MiB limit. Probe binding2 is a uniform, other three storage.

Sequential support validation uses optional per-case stages (maximum8), each
with entry_point and dispatch. All stages use identical input/output buffers;
each stage is a separate compute pass inside one encoder/one submission. Output
starts poisoned once and is read only after the final pass, so missing/reversed
stages cannot be hidden by CPU scratch preparation. Legacy single-entry fixtures
still execute unchanged; full authored-running skinning rerun PASS after the
probe extension. tools/character-support-fixture.mjs supplies independent CPU
foot-height/model/headlamp expectations and missing-final/reversed/corrupt-lamp
negative controls. Fixture generation is not actual support GPU acceptance.

Still open: arbitrary transforms/poses/subnormal flush behavior, reused GPU
buffers and poison recovery, shared browser/native dispatch, complete foot-min
and headlamp consumers, previous PRESENTED pose/history, full game image,
performance measurements and M4. No game FPS improvement or deployment claim.
Next integrate complete GPU pose consumers, not a CPU-readback shortcut.

## Historical Admission Evidence

Coordinator probe native/src/bin/character-skinning-probe.rs executes the actual
shared WGSL under wgpu24/Vulkan, four bindings (0/1 storage-read,2 uniform,
3 storage-write). Each case supplies three packed u32 input arrays, expected
finite f32 output and dispatch dimensions. Output starts NaN-poisoned and has
16 suffix guard words. Every expected output must be written, finite and within
explicit absolute/relative tolerance; suffix must remain bitwise poisoned.
Pipeline and dispatch validation errors reject independently of numerical output.
This probe is not game physics, host integration or FPS proof.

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
