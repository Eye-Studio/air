# Shared indexed boundary force execution

Checkpoint2026-10-04. Real WebGPU RHI and Vulkan numerical execution, not
production water dynamics, persistent puddles, rigid coupling or gameplay FPS.
Read liquid-boundary-csr-gpu.md for frozen f32 neighborhood/kernel invariants.

## Ownership And Units

rhi/liquid-boundary-energy-gpu.mjs::createLiquidBoundaryEnergyGpu owns three
serially reused buffers: density, candidate force N and sticky status. Caller
provides positions, published/frozen forces, offsets and neighbor buffers.
All must be distinct full STORAGE buffers with aligned bounded sizes; caller
keeps input/topology immutable through completion. No queue submission, host
particle readback or physical neighbor construction occurs in this encoder.
Each encode clones64B words into a distinct mapped/unmapped UNIFORM; caller
retires returned uniforms, external buffers and owner only after its fence or
confirmed device loss. Serial encodes may share scratch in ordered commands,
not overlapping unordered work. Failure scopes release partial owned scratch.
Forces remain N: old capillary stage expects acceleration, so direct wiring
would be dimensionally wrong. Mass-aware fluid integration, boundary rigid
reaction and full-root sticky rollback remain required before enabling gameplay.

Four separate passes use one indexed source assembled from the authoritative
boundary WGSL. Optional timestampWrites supplies four caller-owned query
intervals; no query allocation/submission is hidden inside the owner.
Shader row shape is validated on GPU; the RHI does not silently repair CSR.
Count/resource misuse rejects before encoding. Source now has nine counted
anchors; force-work counter adds end-start ONCE AFTER a completed valid row,
instead of one contended atomic per neighbor. Failure counts may differ but
whole rollback and success counters/force arithmetic remain unchanged.

native/src/bin/liquid-surface-tension-probe.rs accepts both-or-neither optional
csrOffsets/csrNeighbors (snake aliases allowed) only for64B boundary mode.
Nine explicit bindings/eight storage; bindings7/8 readonly/min4B. Allocate
empty u32 bindings at4B; bounds65536particles/65537offsets/16medges before
usize-to-u32 conversion. Invalid row contents reach shader rollback, not host
sorting/truncation. Existing8/12/16-word all-pairs modes remain separate.
WGSL is the same externally generated source; no copied Rust numerical kernel.

## Reproduction And Evidence

Build: cargo build --offline --no-default-features --manifest-path
native/Cargo.toml --bin liquid-surface-tension-probe

Run from repository root: node native/tools/liquid-boundary-csr-fixture.mjs
.air-agents/boundary-check [captured-snapshot.bin]

Runner regenerates shader/inputs, executes Vulkan and validates returned forces,
tails, success/rollback and net force/torque. Default31finite cases; adding the
pinned fe5a1561...snapshot gives32. JSON cannot encode NaN, so the browser's
nonfinite-particle case is explicitly excluded, not silently passed. Captured
snapshot hash is checked by the shared loader; raw xyz is geometry, not restart.

Browser source page: tests/liquid-boundary-energy-gpu.html?csr&rhi&captured.
SameIAB2/tab8:33cases pass, console/error arrays empty. Full51804captured
records/4395010edges pass; maxforceerror1.5571e-9N. Actual RTX3060Ti Vulkan32
cases pass; captured max1.3861e-9N, largest dense700case6.9849e-9N.
Legacy25boundary+22homogeneous-energy+15CSF Vulkan regressions pass.
Shader identitya9c88cf007fda0b6ba95aa49b4694bbaaaf6ecaf6ab46080d645e0fe1fdbba11.

Append &gpuProfile for35 identical captured dispatch/readbacks. Five warmup,
30GPU timestamp samples, four nonoverlapping intervals. Baseline median1.96608
ms/p952.162688; row-counter median1.6384ms/p951.96608 on same hardware,
snapshot, CSR and outputs. Browser privacy quantizes timestamps: individual
cheap phases can report0; do not interpret this as no work. This roughly17%
median improvement excludes CPU CSR, uploads, readback, pressure, reconstruction
and optics, and is NOT gameplay FPS. Retain both baseline and after artifacts:
.air-agents/boundary-rhi-gpu-timing-{baseline,row}-20261004.json.

The &validationNegative control injects an out-of-bounds copy and must fail
with the underlying GPU validation error in report.errors. Averroes found a
readback error could skip popErrorScope; catch now drains it before cleanup.
Actual negative evidence boundary-rhi-negative-diagnostics-20261004.json.
Final browser proof boundary-rhi-gpu-final-20261004.json; native tracked runner
proof boundary-csr-native-tracked-20261004-proof.json. Full1478JS tests39.525s
pass; probe offline build and Pro assembly pass. Assembly alone is not GPU.

Cursor f7c1d0ac completed144.731s/two allowed paths/no violations, integrated
with coordinator removal of premature usize truncation. Averroes bounded owner
review closed after diagnostic fix. No live workers or deploy. Native GAME
scheduling, GPU-resident neighbor construction, force/mass kick and root rollback,
pressure/contact/CCD, rigid reaction, moving-glass films and visible-pour/perf
gates remain open. Never schedule the ~700ms CPU graph in every simulation step.
