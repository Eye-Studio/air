---
name: air-render-validation
description: "Verify Air graphics changes with shader/pipeline checks, existing-browser visual regression tests, console/GPU errors, and reproducible CPU/GPU performance measurements. Use before declaring a rendering bug fixed."
---

GPU profiling: docs/gpu-pass-profiling-2026-10-10.md. Use
framePerf=1&gpuPassPerf=1 for actual pass-group async timestamps. Keep image,
console, warmup, adapter and resolution evidence. Transport groups contain
multiple dispatches; do not call group timings individual-stage timings.
Normal startup is uninstrumented. Host tests/build are not measured speedups.

Base-store runtime evidence: docs/glass-base-store-2026-10-10.md. Compare
rolling GPU results after warmup, not QA's cumulative300-frame summary.
Poisoned scratch GPU fixtures must use the selected tree's Hit/water helpers;
main-WIP imports can mismatch release ABI. Native build presently validates
monolithic ray.wgsl only; do not claim every generated shader from Cargo alone.

# Air Render Validation

Game GPU refit: docs/character-gpu-game-integration.md. Same-device A/B checkbox
requires framePerf=1 and prepared characterGpuRefit=1. Preserve world/camera/view
and wait rolling120 warm samples, not random-scene comparisons or cumulative300
summary. Actual GPU/CPU/GPU roundtrip proves local CPU headroom, NOT GPU/FPS
speedup. A missing dispatch leaves stale per-label timing rows; use total timing
and current producer state. All-scene/M4/teardown failure remain open. Record
canvas AND render dimensions: upscaler makes them different.

Refit RHI/admission: docs/character-refit-rhi-admission.md. Actual28 browser JS
refits plus UV-corruption negative control PASS; seven scalar admission cases
each native Vulkan/DX12 PASS. Check hashes, full authored poses, exact UVs,
strict containment, inactive swap regions and failure cleanup. Not game/FPS.

Use seeded lab QA for controlled image/performance A/B: sceneSeed0x414952,
shader time12.5/dt0, same camera/resolution/pixelScale and rolling120 GPU samples.
Old Math.random lab timings were not fully matched despite fixed camera/clock.
See docs/specular-color-store-2026-10-10.md. Source tests/assembly are not GPU
pipeline execution or image acceptance; do not deploy diagnostic baselines.

Direct color-store probe: docs/direct-color-store-2026-10-10.md. Execute the
selected production entry body, not only its old full-record helper. Poison
all leaf colors; preserve independent CPU/original WGSL oracles and tiled reuse.
Successful numeric equivalence does not establish scene image or speedup.

Use for graphics work in Eye-Studio/air. Paths and commands below are relative
to the repository root. This is evidence collection, not permission to change
the user's graphics preferences or replace their scene.
Use `skills/feature-map.md` for evidence routing and `skills/air-physics/SKILL.md`
for real solver execution gates. Record main-tree versus candidate revision.

## Establish A Baseline

Record revision and dirty changes; scene/spawn/camera/time; adapter/backend;
viewport/render scale; monolithic/pro; solver; shadows; DOF; temporal and frame
generation settings. Reuse an already open application tab. If several tabs
exist, identify the intended URL before interacting; do not create duplicates.

Use available approved browser tooling and its documented APIs. If no usable
browser connection exists, say which runtime checks are blocked. Do not turn
source inspection into a claim about the displayed image.

## Validation Levels

1. Run `node native/tools/validate-pro-passes.mjs` for shader assembly and
   unresolved function-name checks. It is regex-based, not a WGSL compiler.
2. Run `npm run build` when JavaScript/assets/build inputs change. A bundle is
   not a validated graphics pipeline.
3. For native/shared shader changes, run
   `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`.
   Its build step validates all active generated WGSL through Naga, including
   pro shaders. This still does not create/execute their GPU pipelines.
4. Compile/create affected pipelines on the actual backend and inspect shader
   diagnostics, validation scopes, uncaptured errors, and device loss. Ensure
   the updated asset revision was loaded.
5. Reproduce the reported visual defect at the original view, then test the
   smallest relevant regression matrix. Compare before/after images or motion
   sequences. A black screen or silent disabled effect is not a fix.
6. Measure with the same settings after warm-up. Separate CPU update/submit,
   actual scene renders, GPU pass times, and presented frames. Report median
   and tail frame times with sample duration, not just the HUD's best FPS.

## Relevant Regression Matrix

Choose cases affected by the patch rather than testing every option blindly:
lab/orbit/Earth; monolithic/pro; free/third-person; still/moving camera;
animated character; one/two lights; near/far glass; resize and scene transition.
For performance comparisons disable frame generation and automatic resolution
changes first, then measure their enabled behavior separately.

Inspect resource allocations and uploads in addition to timing. Frame targets
allocate 116 bytes per render pixel after the full-precision hit-buffer,
float16 post/history and character depth-attachment changes;
extra full-screen
textures can cost more than the shader arithmetic being optimized.

## Completion Record

Report the reproduced cause, code change, tested scenes/modes, console status,
image evidence, and before/after timing with limitations. Mark each result as
source-verified, build-verified, or runtime-verified. Do not claim Metal/macOS
validation from a Windows Cargo check, nor FPS improvements without measurements.

For coordinate/depth changes, also run `npm test` and the production-WGSL GPU
regressions at `/tests/planet-precision.html`; see `docs/world-precision.md`.
