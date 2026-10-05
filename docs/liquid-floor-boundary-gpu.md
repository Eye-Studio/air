# GPU local floor quadrature

2026-10-05: GPU staging for the existing volume-weighted boundary energy.
This does not enable floor wetting in the ordinary scene or fix the puddle renderer.

Subsequent opt-in production-root integration is recorded in
`docs/liquid-dynamic-boundary-count.md`: GPU active counts and real weighted
floor force, eleven actual GPU cases plus 44 legacy cases. The staging-only
limitations below remain relevant to memory/cost; mixed posed glass, wetting
and visible puddle delivery are still open.

## Sources And Contract

`engine/water/floor-boundary-gpu-parameters.mjs` packs an immutable64B ABI.
`rhi/liquid-floor-boundary-gpu.mjs` owns buffers and encodes the shared
`shaders/compute/liquid-floor-boundary.wgsl`. No particle readback/queue submission
inside encode. Five host-separated compute passes: clear, enumerate, hash-link,
unique selection, publication. Every layout uses one uniform/eight storage
buffers, fitting baseline WebGPU. Caller must fence work before destroying the
owner and retire each returned immutable uniform after its own fence.

Each fluid particle gets18^3 candidate slots. Fixed half-space floor centers:
x=anchorX+(ix+.5)*spacing, y=floorY-(iy+.5)*spacing, z likewise, iy>=0.
Resident candidates cover the closed6*spacing halo (twice capillary support),
not an expanding empty global rectangle. Hash chains deduplicate equal integer
keys by minimum candidate index; output order is intentionally nondeterministic.
Weights are spacing^3 cubic meters, separate from opaque geometry.w and mass.
Enumeration culls nonresident candidates before hash insertion; clear touches
only the active prefix, with all bucket heads reset even after count changes.

Actual f32 coordinate/distance admission uses a small outward uncertainty band
including absolute center/point/anchor magnitudes. This is a tested numerical
contract, not proof of identical CPU-f64 admission at every boundary or backend.
The CPU oracle's required keys must be present in GPU output; extra keys must
remain in the documented outward halo. Subtracting only relative distance error
is insufficient for translated coordinates. Spacing/frame precision is checked
before enumeration; unresolved inputs reject rather than collapse voxel centers.
Supported host spacing1e-5..1m and local |xyz|<=4096m, additionally
spacing>=32*f32epsilon*frameMagnitude. Exact minimum uses the f32 lower bound.

Capacity512fluid particles,65536floor samples; 512*18^3 fits the explicit3million
candidate limit. The first worker's17-axis/2million contract could not hold the
full483particle scene and rejected generic lattice spans; coordinator corrected
both without truncating authoring. Budget/NaN/precision failures retain all old
output position/volume bytes and advertise failure. Count0 advertises no active
samples without clearing retained output. Consumers must honor status/count,
not stale tails. Atomic selection cannot publish before all writers finish.

## Evidence

Run `/tests/liquid-floor-boundary-gpu.html` on the source server. Existing
IAB2/tab14 reused. Actual NVIDIA Ampere13 cases pass, errors[]/console[]:
empty, contact, duplicate owners, overlap/negative coordinates, separated spill,
translated512m lattice, elevated fluid, retained outputs after NaN/precision
rejection, sample/chain exhaustion and complete authored483particle glass.
Full glass generates27876resident candidates and868unique floor samples,
matching868CPU samples. Final host encode+queue fence11.1ms is NOT GPU-only
time or gameplay FPS. Final shader normalized SHA256:
`c3be1e0f7a6902b396850639329de1c50bc645bb107c3824e5daac1e41f9878c`.
Evidence `.air-agents/floor-boundary-gpu-final-20261005.json`.

An optimization initially used WGSL-reserved `active`; actual pipeline failed.
The RHI now reports compiler source coordinates; renamed liveSlots and reran
all13GPU cases. Mock negative test covers compilation failure before allocation.
Host tests cover immutable caller configuration, per-encode uniforms, allocation
validation, explicit metrics, endpoint precision and ownership/destruction.
Full1631JS tests/build pass; logs floor-boundary-gpu-accepted-{tests,build}-20261005.
These checks do not prove native Vulkan/Metal execution or optical acceptance.

Cursor d2a00156 completed234.89s,one scoped shader/no violations. Codex Socrates
independent host review found caller aliasing and an f32 minimum-bound mismatch;
both fixed/tested, reviewer closed. No automatic paid retry. Main owns RHI,
parameter contract, compiler validation, GPU oracle and precision/budget fixes.

## Next Integration Gate

Combine actual moving-glass quadrature and world-space adaptive floor samples
in the existing weighted energy/CSR transaction; propagate GPU count/status
without per-step full-particle readback. Keep frame-local poses and fixed weights
separate, root publication/reaction rollback authoritative. Then prove wetting
equilibrium/contact-angle, coupled pour and conserved visible connected films.
Bound memory/cost before ordinary enablement: current512capacity scratch is
roughly73MB and measured staging alone is too costly for120Hz use. Sparse
reconstruction still under-represents spills; this stage does not solve that.
Ordinary gameplay, native, visible puddle/FPS and public release remain open.
