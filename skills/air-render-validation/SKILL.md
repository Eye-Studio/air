---
name: air-render-validation
description: "Verify Air graphics changes with shader/pipeline checks, existing-browser visual regression tests, console/GPU errors, and reproducible CPU/GPU performance measurements. Use before declaring a rendering bug fixed."
---

# Air Render Validation

Use for Air graphics acceptance, not merely shader assembly or source review.
Paths below are repository-relative. Read only the reference for the affected
feature; never load the entire chronological history for a routine check.

## Current State

Actual browser optional GPU pose producer: docs/character-pose-browser-2026-10-11.md.
Existing IAB19 small/reuse/omitted-pass/static/growth and full authored poses PASS.
Separate diagnostic device/readback, not visible game/complete consumers/FPS proof.
Preserve the historical first test-oracle error; successful runs have no new GPU
errors, not an empty all-time console. Complete consumer/PRESENTED/M4 gates open.

Live scheduling: `docs/specular-stage-audit-2026-10-10.md`. Both profiling flags
and timestamps required; grouped/split retain device/scratch, histories NOT reset.
Same-device comparison found no large win; not public/M4 acceptance.

Inactive glass marker-store candidate:
`docs/glass-marker-stores-2026-10-10.md`. GPU poison/reuse and independent
omitted-marker negative controls pass. Fixed night matched image and bounded
timing improvement alone did not close active glass. Subsequent matched
orbit-near image270000RGB exact/GPU6.68->6.16ms closes only that scoped
active-glass regression; broader optics/M4/native gates remain open.

Same-device local atmosphere buttons and exact sky visibility:
docs/sky-boolean-visibility-2026-10-10.md. Button pressed/label/CPU reset tested
in actual app functions and browser, GPU histories explicitly NOT reset.
Night matched270000 RGB exact/GPU8.65ms unchanged; Sunset9.44ms is a different
lighting case, not improvement. No reload/device recreation on switches.

Fixed local Lake day/sunset/night horizon profiles:
`docs/atmosphere-horizon-qa-2026-10-10.md`. Source/build972 checks passed;
fixed night startup passed/errors empty/GPU8.65ms; costly5-8ms reproduction
and day/sunset comparisons remain open. Planet-local solar elevation avoids global-Y
confusion. Total atmosphere work also runs in direct/reflection sky shading;
the explicit atmosphere pass timer alone is not its full cost.

Latest routing/runtime record: `docs/render-validation-routing-2026-10-10.md`.
bc1 Lab stereo/game-jump/free-return and profiler toggle gates are bounded;
they do not certify extended collision/fault injection/M4 or default enable.

Read the TOP of `docs/agent-status.md` and the relevant entry in
`skills/feature-map.md`; recheck live state. Published, primary dirty,
isolated candidate, built dist and already loaded browser can all differ.
Historical evidence never establishes current completion.
For old regressions, search [archived checkpoints](references/validation-history-2026-10-10.md)
by feature/document name and read only the matched section.

## Required Evidence

- Record revision/dirty state and actual browser script URLs, scene, spawn,
  camera/date, backend/adapter, output and internal resolution, render scale,
  solver, Pro/monolithic, shadows/reflections, DOF/temporal/frame generation.
- Reuse the intended existing app tab. Replace it only after authoritative
  absence; do not reload a live compilation because an observation timed out.
  Scene menu currently reloads the page: this is not same-device owner reuse.
- Source checks, assembly, compilation, pipeline execution, visible image and
  measured performance are distinct gates. A silent disabled effect is not a fix.
- Wait for ALL enabled reflection/indirect/atmosphere groups and fresh rolling
  samples. Core-only startup FPS and compilation time are not warm throughput.
- Inspect console/GPU validation errors and device loss; save images/motion and
  settings. If unavailable, state the missing runtime gate explicitly.
- For A/B, match hardware, seeded scene, clock/waves, camera, quality and
  resolution. Disable frame generation/automatic resolution for the baseline.
  Report median/p95/sample count, CPU subsets and actual GPU timestamps;
  subsets are not additional CPU totals. Different views are not speedups.
- Preserve requested real posed silhouettes, optics, wave volume and AA.
  No hidden proxy geometry or disabled quality to pass a budget.
- Document source paths/method, invariants, exact evidence and remaining limits
  through the Feature Knowledge Contract in `skills/feature-map.md`.

## Checks And Routing

- Assembly only: `node native/tools/validate-pro-passes.mjs`.
- Changed JS/build/assets: `npm run build`; affected tests: `npm test`.
- Shared/native shader changes: Cargo/Naga plus affected generated entries.
  Inspect current `native/build.rs` coverage; do not infer all pipelines from
  one Cargo check. Use the scoped Jolt runner in AGENTS.md when Windows needs it.
- GPU profiling: `docs/gpu-pass-profiling-2026-10-10.md`.
  `framePerf=1&gpuPassPerf=1` uses async full-encoder queries, not RAF;
  grouped transport times are not individual dispatch times. Complete pass
  inventories retire absent histories; truncated/frame-only ones cannot.
- Full-pose GPU refit: `docs/character-refit-release-port-2026-10-10.md`.
  Numerical probes/preview poses do not certify gameplay collisions or M4.
- Precision/depth: `docs/world-precision.md`, production GPU precision page.
- Native gates: `docs/native-jolt-integration.md` and
  `docs/native-compile-watchdog.md`. Use scene-smoke only if present in the
  current checkout; its detailed controls are routed by the archive. Hidden
  blocking smoke timings are not gameplay FPS. Never kill the user's normal app.
- Publication: `docs/performance-release-delivery-2026-10-10.md` and
  `docs/deployment-provenance.md`. HTTPS manifest/bundle identity is not GPU
  startup. Commit/push tested milestones; do not publish unaccepted experiments.

Choose the affected regression matrix: lab/orbit/Earth/lake, free/third-person,
mono/stereo, moving/idle/jump, one/two emitters, glass/water/underwater, resize,
mode transitions and failure/recovery. Check allocations/uploads too; use
current target descriptors, not a historical bytes-per-pixel constant.
Do not claim native/Metal/M4 parity from Windows/source-only evidence.
