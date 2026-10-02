# Authored Glass GPU Sequence

2026-10-03: real shared scene, 483 particles, 1/120s steps. The Vulkan probe
chains persistent prior GPU publication, not a CPU-predicted particle path.
`observeOnly` omits a pointwise CPU trajectory oracle, but preserves finite
state checks, pose/time publication checks and bit-exact failure rollback.
It is diagnostic observation, not acceptance of fluid quality.

Static and tilted sequences each ran 240 steps (2.0000001043s). No step rejected.
Independent sequence validation checks names/predecessors, finite numeric state,
normalized quaternion, zero solver/density flags, exact vessel input chaining,
authored pose endpoints, clock and inter-frame motion. It also checks particle
clearance from the finite glass geometry. Minimum clearance: static 1.99e-9m,
tilted 7.20e-9m; maximum inter-frame movement about4.29mm.
The tilt rotates aboutZ at0.4rad/s for steps120..179 only.

After a rejected observation, save the prefix and stop with nonzero exit status.
Do not author later motion from an endpoint the solver did not commit. A real
GPU negative control with work budget1 at step120 saved121 snapshots, rejected
step120 and stopped before step121. The unchanged strict50 fixtures and12
composed root fixtures still pass. Three new contract tests reject malformed
pose/status, missing predecessor, frozen particles, wrong pose/clock and density
failure. This is not conservation, density convergence or spill acceptance.

## Reproduction

```text
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-fluid-probe
node native/tools/glass-fluid-sequence.mjs create .air-agents/glass-tilt-240.json 240 --tilt
native/target/debug/liquid-fluid-probe.exe shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl shaders/compute/liquid-density.wgsl shaders/compute/liquid-frame.wgsl .air-agents/glass-tilt-240.json .air-agents/glass-tilt-240-results.json
node native/tools/glass-fluid-sequence.mjs validate .air-agents/glass-tilt-240.json .air-agents/glass-tilt-240-results.json
node --test tests/glass-sequence-contract.test.mjs
```

## Evolving Surface Images

Uncommitted glass-view integration reconstructed actual snapshots0,31,119,239
using the production surface compute shader. All four fields passed full CPU
comparison: max scalar error6.10015e-7, max gradient error9.19420e-5.
Images `.air-agents/glass-tilt-view-{0,31,119,239}.png` were rendered and inspected:
the population settles and the tilted surface changes visibly. They remain
coarse256x192 prototype images, not final water appearance.
View-pass-only medians3.289..3.921ms on RTX3060Ti/Vulkan/NVIDIA617.14 exclude
fluid compute, reconstruction and host. They are not application FPS.

These are separately uploaded snapshots: continuous fluid state was GPU-resident,
but this image chain does not prove zero-readback live host integration. The
surface extraction validates every recorded snapshot before choosing four,
and labels outputs isolated snapshots; run full sequence validation separately.
Browser TLS trust/controls/FPS, longer runs, conservation, density convergence,
spill-domain growth, pouring and native game entry remain open. Optical thin-water
continuation and reflected-branch radiance also remain open.
