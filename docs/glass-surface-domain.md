# Moving Glass Surface Domain

2026-10-03: the glass runtime now follows committed GPU particles with a translated
fixed-pitch reconstruction grid. The previous fixed24cm box froze after lifting
the authored glass outside it. This is recentering, not unlimited spill-domain
growth: separated liquid wider than the allocated extent still rejects without
silently coarsening, clipping or deleting particles.

## Shared Contract

- Surface uniform stays80B; float18 is exact0/1 `fitDomain`, default0 for legacy
  callers. Glass runtime defaults1 and validates the option before allocating.
- Fitted mode reserves candidate vec4[0] for grid minimum; nodes start at1.
  Published field/pose ABI and eight-storage-binding budget do not change.
- Queue order: clear/preflight, fit, hash, reconstruct, publish. Fit reads live
  particles on GPU; no normal particle readback, CPU re-upload or vessel-following
  assumption is used. Reserved scratch is initialized before validation.
- Grid step/dimensions/support/kernel stay unchanged. Prefer lattice snapping;
  if snapping wastes capacity, use a representable lower bound instead.
- Support extrema round outward. GPU integer significands and guard/round/sticky
  bits avoid arithmetic-error recovery that can be lost during shader compilation.
  The independent CPU oracle uses f64 endpoint comparison then adjacent f32.
  This is tested in the valid local-domain envelope, not a blanket IEEE/subnormal
  conformance claim for every GPU.
- Failed fitting restores the whole prior field including pose, grid and clock.
  Physics/field publication still are not a single atomic transaction.

## Evidence

GPU phase measurement and extrema-first fitting refactor:
see glass-surface-performance.md. Grid pitch and directed bounds remain exact;
the measured cost is surface compute only, not game FPS.

Actual483particle lift:240Vulkan steps,2.0000001043s,0.3m vessel rise, no rejected
step. Maximum particle displacement0.316881m; count remains483. These checks
do not establish volume conservation, density convergence, pouring or FPS.
The real final snapshot fails with old fixed-domain mode, but succeeds fitted.

Forty fitted Vulkan fixtures pass full scalar/gradient comparison with independent
CPU reconstruction: four evolving lift snapshots, exact-capacity unsnapped case,
outward-rounding case, two rollback negatives and32signed rounding cases. Max
scalar error1.66530e-6; max gradient error1.48600e-4. All20legacy fixtures also pass.
The lifted final field was rendered/inspected at256x192 using the uncommitted
glass-view integration and a camera shifted by the committed lift height.
View-pass median4.215808ms/14samples excludes solver/reconstruction/host; no full
runtime performance acceptance. Browser controls remain unverified due TLS trust.

Cursor liquid-surface-domain-20261003-v1-e0e5485c exited0/94.504s with two allowed
files. Main corrected outward bounds and exact-fit fallback after Codex Hegel's
static findings; both counterexamples then passed actualGPU comparison. No claim
of an independent post-fix review. Broader spilled/multi-grid and world-floor
liquid coupling remain open.

## Reproduction

```text
node native/tools/glass-fluid-sequence.mjs create .air-agents/glass-lift-240.json 240 --lift
native/target/debug/liquid-fluid-probe.exe shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl shaders/compute/liquid-density.wgsl shaders/compute/liquid-frame.wgsl .air-agents/glass-lift-240.json .air-agents/glass-lift-240-results.json
node native/tools/glass-fluid-sequence.mjs validate .air-agents/glass-lift-240.json .air-agents/glass-lift-240-results.json
node native/tools/liquid-surface-domain-fixture.mjs .air-agents/glass-lift-240-results.json .air-agents/glass-lift-domain.json
native/target/debug/liquid-surface-probe.exe shaders/compute/liquid-surface.wgsl .air-agents/glass-lift-domain.json .air-agents/glass-lift-domain-results.json
node native/tools/liquid-surface-fixture.mjs .air-agents/glass-lift-domain.json .air-agents/glass-lift-domain-results.json
node --test tests/water-surface-domain.test.mjs tests/water-surface-gpu.test.mjs tests/glass-liquid-runtime.test.mjs
```

Use freshly rebuilt probes. Scene/view/host integration stays a separate WIP
acceptance gate; the reconstruction owner and shader are the shared engine path.

## Spill Growth Sizing Oracle, 2026-10-03

`planLiquidSurfaceGrowth` is an independent CPU sizing oracle, not a new GPU
specification or runtime upload. It preserves the canonical f32 pitch, derives
outward support bounds from every particle, and caps the plan at1024nodes/axis
and1048576nodes total. Snapping is optional: on capacity exhaustion retry all
axes at their outward lower bound before rejecting. No coarsening or particle
deletion is permitted. Existing fixed-domain fitting shares input/bound checks
but retains its original fixed dimensions and failure behavior.

All480 saved actual Vulkan floor-pour snapshots,483particles each, fit this
budget with every support endpoint contained. Maximum plan is302x6x344 =623328
nodes at8mm pitch, frame479. Read only the first particleCount*4 floats of each
probe `actual` record: the remaining half contains velocities, not positions.
A full-capacity published field requires16777344bytes including its header;
scratch/frozen allocations are additional. This is sizing evidence, not GPU
dispatch timing, full field reconstruction, browser rendering or spill acceptance.

Next integration must retain GPU-resident particle bounds, generated dispatch
sizes, complete failure rollback and a consistent published header/field pair.
Do not pass this plan through the legacy64-axis GPU parameter contract.
