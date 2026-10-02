# Volumetric Liquid Surface Field

This is continuous density reconstruction for the small-volume particle mode,
not the lake wave model, a rendered glass scene, or completed optical transport.
The liquid is not drawn as opaque particle spheres.

## Shared Contract

`engine/water/surface-field.mjs` authenticates immutable local-meter grid specs
and packs an 80-byte uniform. Each node stores density and the analytic poly6
gradient, using particle volume rather than mass units. Node order is X fastest,
then Y, then Z. The output starts with eight vec4 header entries followed by
vec4 density/gradient nodes. GPU nodes use f32 coordinates; the independent
all-particle CPU oracle evaluates that same representable lattice in doubles.
The CPU sampler differentiates the continuous trilinear scalar itself, using
actual adjacent coordinate widths, not an unrelated interpolated normal.
This is C0 interpolation, not an accepted smooth optical surface or proof of
volume conservation. Iso-level calibration and interface quality remain open.

`shaders/compute/liquid-surface.wgsl` uses four queue-ordered phases: clear hash,
build linked cells, reconstruct nodes, publish. The 27-cell search verifies
exact signed cells despite hash aliases and counts bounded candidate visits.
Exhausted work, support-domain clipping, nonrepresentable grids, overflow and
invalid controls invalidate the whole update. Publication restores the full
frozen buffer extent even when the declared node count is invalid. The last
phase must not discover new failures after publication starts.

The grid is bounded to 64 nodes per axis and local/hash coordinates to 4096;
particle count is bounded to 8192. Full particle support must fit inside the
grid. This rejects clipping instead of making spilled water silently disappear.
Dynamic reconstruction domains for spills remain required, not implemented.

Optional coherent render pose/time now uses read-only storage binding8 and
uniform options.y exact0/1; headers4..6 contain its three vec4 entries only when
header1.z is1. All metadata validates before publication and rolls back with the
field. See glass-liquid-runtime.md for ABI, twenty actual Vulkan witnesses and
the distinction between coherent rendering and atomic physics/field state.

`rhi/liquid-surface-gpu.mjs` consumes the solver's live committed GPU position
buffer on the same device/queue without normal particle readback. It preserves
the previous field before dispatch and owns scratch/publication buffers and
unique per-submission uniforms. Caller owns input-buffer lifetime and must not
destroy it until submitted work completes. Returned field handles are live,
not snapshots. Completion reports queue/validation failure, not shader-status
acceptance. A failed fence query retains resources until later confirmed
completion or device loss. Do not bind the owner's writable buffers as input.
Dispose only after submitting downstream render reads; no later use is legal.

## Evidence, 2026-10-02

Built `liquid-surface-probe` offline; actual shared WGSL pipeline creation and
four-pass dispatch passed on Vulkan, RTX 3060 Ti, NVIDIA 617.14. Fourteen cases
cover empty/single/overlap/coincident particles, hash aliases, noncubic
anisotropic off-axis geometry, visit exhaustion, support clipping, short input,
invalid scalar, zero/short node controls, aggregate overflow and collapsed grid.
Frozen and initial-publication contents differ: exact whole-buffer restoration
is checked, not just a zero failure flag or unchanged preinitialized output.
Maximum scalar error was 3.7424e-7 and gradient error 2.1887e-5 against the CPU
oracle. Unit checks include finite-difference interpolation derivatives and
mock resource/validation/fence failure witnesses. Mock RHI tests do not prove
browser pipeline execution, images or frame cost.

Reproduce:

```text
node native/tools/liquid-surface-fixture.mjs .air-agents/surface-fixtures.json
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-surface-probe
native/target/debug/liquid-surface-probe.exe shaders/compute/liquid-surface.wgsl .air-agents/surface-fixtures.json .air-agents/surface-results.json
node native/tools/liquid-surface-fixture.mjs .air-agents/surface-fixtures.json .air-agents/surface-results.json
node --test tests/water-surface-field.test.mjs tests/water-surface-gpu.test.mjs
```

Remaining delivery gates: game scene and host controls, solver-to-field runtime
wiring in both hosts, field intersection/normal agreement in shared rendering,
finite glass/water interfaces and optical transport, spill domains, independent
review, actual matched visual and performance acceptance. Do not present these
numeric witnesses as a usable glass-water scene.
