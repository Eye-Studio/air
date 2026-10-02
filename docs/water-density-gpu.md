# Shared Liquid Density Compute

Checked2026-10-02. `shaders/compute/liquid-density.wgsl` implements one GPU
Jacobi density iteration, not the complete liquid solver or rendered glass.
No CPU neighbor upload: the device builds a linked spatial hash itself.

## ABI And Phases

Group0 bindings:
- 0:32byte uniform: count,bucketCount,maxVisits,pad u32; h,mass,restDensity,epsilon f32.
- 1: frozen local-meter positions,16byte vec4f per particle (w preserved).
- 2: bucket heads, atomic u32 per bucket, sentinel0xffffffff.
- 3: next index, u32 per particle.
- 4: candidate constraints vec4f: density,compression,lambda,degeneracy.
- 5: candidate corrected positions vec4f, separate from frozen input.
- 6:16byte atomic status: invalid flags,lambda visits,correction visits,coincident count.
- 7: committed positions vec4f, separate from frozen inputs and candidates.

Execute clearCells,buildCells,densityLambda,projectPositions in separate ordered
compute passes, then commitPositions (workgroup64). Clear covers max(bucketCount,4) lanes; others cover
count lanes. This clears live bucket heads and all diagnostics every iteration.
Atomic insertion publishes next links before the following phase reads them.
Each27-cell query filters candidates by exact signed cell before contribution;
hash aliases consume work but never duplicate density. Every hash-chain candidate
counts toward a per-particle/pass visit budget. Invalid index/cycle/budget/scalar/
capacity or numeric range sets a nonzero global flag.

commitPositions reads the final global status only after all candidate lanes
complete: any nonzero flag copies every original input; otherwise it publishes
every candidate. Late failure can leave scratch lanes written but cannot publish
partial liquid. Never bypass this phase or treat scratch zeros as corrections. Multiple density
iterations need new hash construction for each new frozen position set.

Same compression-only PBF equations as CPU reference: self poly6 term, mass/rest
scaled spiky gradient, full own-gradient denominator plus epsilon in1/m2, zero
lambda for zero constraint even when epsilon0, simultaneous Jacobi correction.
Position/h cell bound4096 requires local rebasing; the solver does not silently
clamp far spills. F32 rounding differs from CPU f64. Coincidence is diagnostic,
not removal of particles or substitute surface tension.

## Reproduce

```text
node --test tests/water-density-fixture.test.mjs
node native/tools/liquid-density-fixture.mjs .air-agents/liquid-density-fixture.json
cargo run --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-density-probe -- shaders/compute/liquid-density.wgsl .air-agents/liquid-density-fixture.json
```

Native probe uses the common WGSL directly, explicit ABI layouts and real Vulkan
dispatches with diagnostic readback. Independent exhaustive JS oracle derives
equations separately and agrees with the CPU spatial implementation for one
iteration; no oracle neighbor table reaches GPU. Compare all density/constraint/
lambda/degeneracy and corrected positions, not merely nonzero output.

RTX3060Ti Vulkan passed9fixtures/234numerical particles: self/epsilon0, compressed
pair, negative-cell75particle lattice, forced1/7bucket aliases and regularized
coincidence. Visit exhaustion, unrepresentable cells and singular compression
set invalid flags. Deliberately doubled expected self-density failed component0
as required. Logs: .air-agents/liquid-density-gpu-20261002-v1.log.
First runtime compile rejected reserved WGSL name target; corrected to targetCell
and rerun. Assembly/Cargo alone would not have proved this shader working.
Full JS suite686PASS/zero skips61.622s in
.air-agents/full-suite-liquid-density-gpu-20261002-v1.log.

Independent Newton review found no actionable scoped defect; bounded f32 probes
covered1,842,525boundary pairs across9radii without missing adjacent support.
That CPU math probe is not a claim about every GPU division result.

## Remaining Delivery

Connect the WebGPU RHI owner to gameplay, add native production scheduling, repeated density
iterations with moving-glass GPU contact/gravity/velocity, reconstruction of a
continuous liquid surface, multi-medium glass/water transport and scene UI.
Browser/Metal execution, gameplay performance, conservation/leakage and full
particle-fluid feature acceptance are open. Per-neighbor diagnostic global
atomics may limit throughput; measure then batch without losing failure/work
accounting. No full-fluid/GPU-speed/scene parity claim from this probe.

## GPU Residency And Commit Update

`rhi/liquid-density-gpu.mjs` now owns WebGPU allocation/submission for this single
density iteration. Capacity<=8192,buckets<=65536; upload writes committed state,
step copies to immutable frozen inputs and submits five ordered phases. Each
submission has its own32byte immutable uniform; no parameters overwritten before
submission. No per-particle readback in ordinary stepping. Status supports
COPY_SRC for optional diagnostics. Revision/count describe submissions, not CPU
proof of successful simulation; returned buffers are LIVE shared handles, not
snapshots. Consume them in queue order before subsequent uploads/steps.

Dispose returns the same completion promise on repeated calls, blocks further
use immediately, and destroys buffers only after submitted work. Uniforms retire
even when completion rejects. Creation validation scope includes allocation;
partial failures destroy owned buffers. Positive values underflowing float32,
overflowed parameters and nonlocal uploads reject before submission. Real cell
domain remains shader position/h<=4096, not the coarse host4096meter guard.

Actual Vulkan5phase probe passed11fixtures/1234numerical particles, including
1000particle compressed volume and four invalid cases with BIT-EXACT rollback
of the entire population. Mixed singular/regular lanes cannot leak partial
corrections. GPU timestamp sample for1000particles0.457728ms (RTX3060Ti), all
five phases excluding CPU/readback. One diagnostic sample is not steady gameplay
FPS or whole fluid/contact/render performance. Log:
.air-agents/liquid-density-commit-gpu-20261002-v1.log.

Cursor implementation had8mock tests; coordinator repaired float32 conversion,
scope lifetime, rejected-completion retirement and repeated-dispose behavior,
then added regressions. Independent Archimedes review found no other actionable
scoped queue/commit/binding issue; bounded mocks only. Browser execution, native
production ownership and full-frame fluid rollback remain open. This per-iteration
commit must not be advertised as complete gravity/contact solver transaction.
Full suite696PASS/zero skips61.856s before the final positive-epsilon underflow
guard; post-guard focused10PASS/zero skips65.719ms. Logs are diagnostic evidence,
not browser/Metal execution or a visible glass scene.
