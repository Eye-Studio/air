# Mixed posed glass and adaptive floor root

2026-10-05. Supersedes the dynamic path's previous prohibition on pose/reaction
in `docs/liquid-dynamic-boundary-count.md`, not its ordinary-scene delivery gates.

Ordinary scene adoption and measured failures are now recorded in
`docs/glass-scene-boundary-coupling.md`: it starts, but the full pour exhausts
adaptive floor reserve and simulation is slow. Do not rerun synthetic tests as
a substitute for resolving those actual game gates.

## Sources And Method

`rhi/liquid-mixed-boundary-gpu.mjs` owns borrowed combined position/volume
buffers. Glass-local samples form a fixed prefix; adaptive world-local floor
samples follow at `bodyCount*16` position bytes and `bodyCount*4` volume bytes.
GPU count resolution adds the fixed prefix to the active floor count without
particle/count readback. Snapshot metadata now includes `staticB` in
`rhi/liquid-boundary-count-gpu.mjs`; the shader and its 16-byte ABI are unchanged.
This host metadata is a contract, not independent GPU provenance certification.

`rhi/liquid-boundary-capillary-gpu.mjs` and `rhi/liquid-fluid-gpu.mjs` require
`staticB === bodyCount` before encoding dynamic posed boundaries. The pose owner
copies actual GPU B count into pose16 word0; only its body prefix transforms.
The reaction owner copies actual B into reaction32 word2 but dispatches/reduces
only fixed bodyCount. Floor forces therefore affect fluid, not glass rigid
feedback. CSR/weighted energy/kick receive the same actual prefix. No numerical
WGSL kernel is changed, and default static mode preserves original uniforms.

Caller records floor staging then mixed encoding, submits in queue order, and
passes the boundary packet to a single-substep production fluid root. Root-gated
rigid feedback is unchanged. Mutable usage options are copied/frozen; buffer
sizes/usages/aliases reject before temporary allocation or commands. Partial
creation, count-pass faults and geometry-copy failures retire all newly owned
resources while preserving caller inputs/persistent output. Discard a failed
encoder. Fence before destroying/reusing borrowed output or retiring snapshots.

## Acceptance Evidence

`/tests/liquid-mixed-boundary-gpu.html` on the existing source server executes
nine actual WebGPU cases: identity, quarter-turn and translated prefix; far
glass with exactly zero floor-derived reaction; empty floor retaining glass;
resumed floor with poisoned inactive tails; pause; healthy step; failed floor
producer retaining that healthy step's positions/velocities/vessel clock
bitwise and zeroing rejected reaction. Tests compare every active F/B force and
glass-only impulse/moment with independent f64 references.

Evidence `.air-agents/mixed-boundary-root-final-20261005.json` contains raw shader
hashes, errors and numerical residuals. All nine pass, console/errors empty;
maximum force error below8e-10 N, impulse/moment error below4e-13 in their
respective units. These are synthetic two-fluid/one-body-sample contract
fixtures, not calibrated wetting or a physically authored whole-glass pour.
No FPS or GPU-only timing is inferred from them.

Six mixed-owner mock cases cover offsets, caller lifetime, unique snapshots,
immutable usage, all four geometry-copy faults, count allocation/bind/pass
faults, partial persistent creation and cleanup continuing after destroy faults.
Production root mock tests reject missing/mismatched static prefix before any
commands and verify count copies reach pose/reaction uniforms. Cursor e77aad17
implemented child owners/tests; coordinator integrated. Codex Schrodinger
review found mutable usage; fixed and covered, remaining acceptance gaps tracked.

Full `npm test`:1648 pass/zero failures,40.546s. `npm run build` passes.
Post-change `/tests/liquid-boundary-fluid-gpu.html` passes all44legacyGPU cases,
console/errors empty, saved in `.air-agents/mixed-boundary-legacy-gpu-20261005.json`.
Both pages reuse the existing IAB2/tab14; no new tabs or notifications.

## Remaining Work

Ordinary scene adoption with real glass quadrature, full controlled pour,
conservation/visible puddle, contact-angle wetting, thin films, surface budget,
simulation cadence and native are open. Single-substep/freshness/fencing caller
requirements remain. Floor staging still has large scratch and measurable
cost; do not turn it on blindly at120Hz or claim tests solve spill slowdown.
No Telegram diagnostics or public game deployment accompany this work.
