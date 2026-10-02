# Liquid Field Interface Prototype

Shared source is shaders/webgpu/ray-liquid.js. Both browser script loading and
native shader assembly expose createRayLiquidWGSL; native exports the identical
helpers as liquid-interface.wgsl. It is NOT yet included in active scene tracing,
given a production storage binding, or connected to a visible glass scene.

The helper reads the eight-vec4 surface header plus reconstructed scalar nodes
described in water-liquid-surface.md. Ray inputs are solver-local meters with
an unmodified direction: returned t retains the caller's parameter units. The
outward normal is minus the gradient of the actual trilinear scalar, not the
stored poly6 node gradient. Density >= iso is liquid interior.

An AABB clip and DDA visit intersected cells only. Within each segment, corner
products form a cubic in local [0,1]; derivative critical points divide it into
monotone brackets, with 24 bisection iterations. Local parameters and signed
corner residuals avoid large absolute-t polynomial cancellation. Fixed-step
marching is not substituted for finding multiple roots inside one cell.

LiquidFieldHit distinguishes valid hit/miss, invalid/unresolved computation,
and exhausted traversal. A cell budget is 1..256. Completion exactly at that
budget is a valid miss. Inclusive starting-face roots must be tested before
stepping outside. A nearby endpoint residual is not sufficient for a hit.
Numerically unresolved critical contacts return valid=0, exhausted=0; the
nonbinary tangent witness at 1/13 intentionally uses this path. A precision
refinement/fallback must resolve these before optical scene acceptance. Do not
treat an invalid result as transparent empty space or call grazing correctness
complete. Exact f32 zero contacts alone are not a general robust-root proof.

The independent offline CPU oracle enumerates all cells, fits the polynomial
from scalar samples in doubles and uses 50 bisections. It evaluates the actual
enumerated cell, including rounded slab endpoints, not a global sampler that
returns zero outside the lattice. This is diagnostic, not a per-pixel algorithm.
Native expectations use the actual packed f32 ray inputs and scalar nodes.

## Evidence, 2026-10-02

Actual Naga compilation/pipeline execution on Vulkan RTX3060Ti/NVIDIA617.14
passed 14 fixtures with 30 rays: plane entries/exits/misses, interval clipping,
three roots within one unit cell, binary regular tangent, near-tangent and
shallow positive misses, outgoing-face endpoint, exact-budget miss, low-density
miss, explicitly unresolved nonbinary tangent and earlier uncertain contact
before a later root, anisotropic reconstructed field,
exhausted work and invalid header. Fourteen resolved hits have maximum t error
3.4273e-8 and normal-vector error1.6862e-5 against the CPU oracle. This is a
sparse numerical witness, not a dense screen/optical/performance acceptance.

Reproduce:

```text
node native/tools/assemble-shaders.mjs
node native/tools/liquid-ray-fixture.mjs .air-agents/liquid-rays.json
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-ray-probe
native/target/debug/liquid-ray-probe.exe native/shaders/generated/liquid-interface.wgsl .air-agents/liquid-rays.json .air-agents/liquid-ray-results.json
node native/tools/liquid-ray-fixture.mjs .air-agents/liquid-rays.json .air-agents/liquid-ray-results.json
node --test tests/water-liquid-rays.test.mjs
```

Next delivery gates are precision refinement, shared renderer bindings and
medium entry/exit transport, GPU solver/field/renderer ordering, finite glass
geometry, movable-vessel scene controls, spill domains and real matched images
and frame times. These helpers do not finish those features.
