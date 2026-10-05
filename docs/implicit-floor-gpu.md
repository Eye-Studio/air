# Implicit Finite Floor GPU Force

## Implementation

This supersedes the CPU-only next step in `docs/implicit-floor-force.md`, not
the ordinary scene's explicit producer. The production fluid transaction is
not connected to this force owner yet. Full pour, conserved optical spill,
wetting, native and gameplay performance remain open.

Sources:

- `engine/water/implicit-floor-parameters.mjs`: shared96B layout, five entry
  names,512 fluid/2048 real capacity and729 local query slots.
- `engine/water/implicit-floor-source.mjs`: fail-closed assembly from canonical
  boundary-energy functions and the existing floor's closed-ball predicate.
- `shaders/compute/liquid-implicit-floor.wgsl`: local real/virtual density and
  force passes; no global floor list or floor force array.
- `rhi/liquid-implicit-floor-gpu.mjs`: shared force-N execution/ownership, no
  simulation, submission, particle readback or scene authoring.
- `tests/liquid-implicit-floor-gpu.html` and its browser module: actual WebGPU
  fixtures, rounded explicit GPU floor geometry, independent weighted CSR oracle.

The assembler takes three source strings, not filesystem access. It transplants
finite checks, validParticle, support, cubic shape/derivative, softWeight and
pairWeight from the original boundary-energy WGSL. The original closedBall
uses a checked parameter adapter. Numerical functions are not separately tuned.
Host ABI constants are shared between packer and assembler; WGSL anchors fail
closed when source contracts change. This is a different geometry traversal,
not a replacement energy model or dry-solid energy subtraction.

Real contributors and floor membership witnesses currently use all-real scans.
This avoids incomplete CSR closure during numerical adoption, but is not the
final spatial optimization. A future indexed path must cover the padded4h
dependency from the CPU contract, then retain original narrow predicates.

## ABI And Publication

Uniform96B has the original64B energy prefix followed by floor metrics vec4f
(floorY,anchorX,anchorZ,0) and limits vec4u(capacity,729,0,0). Eight storage
bindings hold real positions, separate volumes, real densities, local queried
densities, private forces, status, published forces and frozen publication.

Five separate compute passes clear, evaluate real density, evaluate virtual
density, force, then publish. The virtual pass dispatches12 groups in X and
one Y row per real node. Each row enumerates fixed9^3 floor lattice indices
around that node; negative floor layers and out-of-support queries are skipped.
Nested floor neighborhoods remain local. The cache size depends only on real
capacity, not the AABB/spread or union count of spilled fluid.

At1114 capacity the virtual cache is12993696bytes; at2048 it is23887872bytes.
No old floor reserve is used by this owner. Fluid/glass geometry is frozen,
raw BB terms and separate volume ratios retained. Local frame, spacing,
rounding, positive normal volume and finite-intermediate guards reject unsafe
work. Candidate forces are newtons, not accelerations or impulses.

Status is `[failed, realDensityCount, virtualSlotCount, forceCount]`.
Acceptance requires exactly `[0,n,n*729,n]`. Success publishes only the active
prefix; empty work leaves publication intact. Rejection restores the whole
frozen buffer. No status writes occur in publication. Counts are guarded before
addition. NaN inactive tails are never consumed.

This status is NOT CSR energy status. The existing mass-kick consumer expects
`status[2]==offsets[n]`; do not forge CSR offsets or pass this packet through
unchanged. Next introduce a checked force-proof specialization at the kick
consumer, retaining the same numerical kick and sticky whole-root rejection.
Then reuse posed authored glass and rigid reduction with actual root tests,
before replacing ordinary floor staging. No double capillary kick is allowed.

## Ownership And Review

Caller owns frozen inputs, encoder submission and retirement fences. Encodes
return distinct immutable96B uniforms. Borrowed buffers never belong to the
owner; aliasing and sizes fail before recording commands. Persistent scratch
destruction retries only failed resources and blocks subsequent encodes.

Compilation diagnostics and all pipeline promises are accepted before scratch
allocation. Validation and allocation out-of-memory scopes are checked. A
uniform cleanup failure retains the encode cause plus retry retirement handle.
Codex Helmholtz independently found those three initialization/cleanup issues;
coordinator fixed all and added fault regressions. Cursor5f6f85ff completed
371.445s/three allowed files/no violations, no paid retry. Review did not claim
GPU acceptance; coordinator performed it afterward.

## Actual Evidence (2026-10-05)

Existing source4176/IAB2/tab14 reused. Fifteen actual GPU cases passed,
uncaptured errors[] and console errors[]. Saved report:
`.air-agents/implicit-floor-gpu-20261005.json`; screenshot alongside it.
The report includes normalized source hashes. Maximum real force error against
the complete weighted oracle on actual rounded GPU-floor geometry was
8.222023606656997e-10N. Accepted comparison threshold is3e-9N plus2e-5 relative.

Cases cover weighted glass, fractional anchors,100m rounded anchor, outward
halo edge, far/dry glass, actual483F+631glass,64 separated spills requiring29184
explicit floor nodes, poisoned inactive tails, empty work, activeNaN, zero
volume, unsafe precision, distinct subnormal separation, and recovery after
rejection. Root rollback and gameplay images are separate, still-open gates.

Authored seed encode+queue+diagnostic readback wall time in this run was8.6ms;
64 spills8.1ms. These are single host observations, NOT GPU timestamps,
realtime simulation cadence or gameplayFPS. No performance release claim.

Full1695JS passed/zero failures/40.429s before final constant de-duplication;
14 final focused tests passed afterward. Web build and Pro assembly passed.
Pro assembly does not compile this shader or establish native execution. Actual
browser pipeline execution above is the evidence for this new GPU candidate.
No ordinary source switch, native runtime acceptance, public deployment or
Telegram diagnostic accompanies it. Original goal remains open.
