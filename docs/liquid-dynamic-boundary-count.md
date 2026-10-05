# GPU-counted floor energy in the fluid root

2026-10-05 scoped integration, not an ordinary glass-scene release.

Subsequent mixed posed-glass/floor integration:
`docs/liquid-mixed-boundary-root.md`. It supersedes the pose/reaction prohibition
below; single-substep, caller freshness and ordinary-pour delivery limits remain.

## Implementation

- `shaders/compute/liquid-boundary-count.wgsl` resolves the floor producer's
  status and active sample count into a distinct immutable 16-byte snapshot:
  total F+B, active B, failure flag, reserved zero. Its uniform contains F,
  static B, producer capacity and combined boundary capacity. Failed producers
  or capacity overflow publish sentinel counts so downstream passes reject.
- `rhi/liquid-boundary-count-gpu.mjs` validates capacities and buffer usages,
  records one pass without submission/readback, and returns separately allocated
  uniform/snapshot resources. The caller owns submission, fencing and retirement.
- `rhi/liquid-boundary-neighbors-gpu.mjs`, `liquid-boundary-energy-gpu.mjs`
  and `liquid-boundary-kick-gpu.mjs` copy actual GPU counts into each step's
  immutable uniforms before compute. Host counts remain allocation/dispatch
  upper bounds, not asserted active GPU counts.
- `engine/water/boundary-dynamic-count-source.mjs` specializes the assembled
  energy/kick CSR exact-size checks into bounded active-prefix checks. Anchor
  counts fail closed; numerical kernels, self/edge/order and publication checks
  remain unchanged. Default static shader assembly is unchanged.
- `rhi/liquid-boundary-capillary-gpu.mjs` and `rhi/liquid-fluid-gpu.mjs`
  accept snapshots only in explicit `dynamicCounts:true` mode. Floor energy
  runs inside the existing production root before motion/density/publication.

## Invariants

Failed staging/count/energy rejects physical publication, preserving positions,
velocities and vessel clock. Inactive position/volume tails must never affect
forces, including NaN tails. Snapshot F and capacity metadata must match the
host transaction; buffer aliases are rejected before encoding. Dynamic
`stepFrame` requires exactly one substep: a floor halo cannot be reused for
privately evolved positions. Snapshot freshness/provenance, geometry coherence
and retirement remain caller contracts, not GPU epoch certification.

The current dynamic path rejects `poseFromVessel` and `rigidReaction`. It
accepts already world-local floor geometry, not a complete mixed moving-glass
and floor reaction pipeline. Supporting a static prefix in the count resolver
alone does not establish geometry merging or correct force attribution.

## Reproducible Evidence

On the source server open `/tests/liquid-dynamic-floor-gpu.html`. Eleven real
WebGPU cases pass: nonzero force, disappearance/resumption, poisoned inactive
tails, two fluid particles, pause, exact sample capacity, producer exhaustion,
count-capacity rejection, healthy recovery fixture and reverse-order snapshot
reads. Maximum force error against independent f64 weighted floor energy is
1.7711569292092316e-11 N. Production count resolution precedes fluid submission
without an intermediate CPU count read. Diagnostic oracle reads happen afterward.

Evidence: `.air-agents/dynamic-floor-root-final-20261005.json`. Count shader
normalized SHA256 is
`488605f7e802abc5b64f67714245722cc0870c82404cb306e585b82e0a844edf`.
The existing `/tests/liquid-boundary-fluid-gpu.html` also passes all 44 legacy
GPU cases after these changes, console/errors empty; saved in
`.air-agents/dynamic-count-legacy-gpu-20261005.json`. Same IAB2/tab14 reused.
Full `npm test`: 1635 pass, zero failures, 40.7945 s. `npm run build` passes.
Cursor e045d99f supplied scoped child RHI/specializer changes; coordinator
integrated and validated. Codex Carson reviewed count/coordinator contracts;
no concrete scoped finding, caller freshness remains explicitly unproven.

## Open Delivery Gates

This fixture has one/two particles, zero gravity and a synthetic local floor;
it is not a whole-glass pour or a performance measurement. Material coefficients
are test inputs, not calibrated contact angles or confirmed wetting. Next merge
posed glass with adaptive floor samples and retain glass-only rigid reaction,
then verify the actual controlled pour, conserved visible puddle, wetting/film,
surface reconstruction budgets and simulation cadence. Native integration,
public deployment and the original game/platform goal remain open. No Telegram
diagnostic or game deployment accompanies this checkpoint.
