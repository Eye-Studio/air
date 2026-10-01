# World And Render Precision

## Coordinate Contract

- Simulation/world positions remain CPU doubles (JavaScript Number, Rust f64).
- Subtract the render camera/origin on the CPU before converting object positions
  to GPU floats. A planet's radius is not a reason to scale down the world.
- Keep camera altitude separate from the large body radius. In planet/shell
  intersections, expand the quadratic using local radial/tangential offsets;
  evaluate the small root using c/q rather than subtracting large equal roots.
- Keep secondary ray origins in the same local frame. Reconstructing a huge
  world position and subtracting it again loses the precision rebasing provided.
- Post uses the current camera as origin. Previous camera position is a CPU-double
  difference converted to f32, not two global f32 positions subtracted on GPU.
- This fixes the current single-body renderer. It does not implement a solar
  system: additional bodies need their own relative transforms, radius/altitude
  references, visibility/LOD and precision budgets. Do not put astronomical
  positions directly in a shared f32 scene buffer.

## Resource Contract

`gbufHit0` is RGBA32F: normal.xyz and metric ray distance.w. All pro layouts,
shader declarations and frame targets must agree. Materials and effect colors
remain RGBA16F. Cost increase: 8 bytes per render pixel, about 15.8 MiB at 1080p,
63.3 MiB at 4K. Total existing frame targets now use 100 bytes per render pixel.

Effect-stage alpha still carries log2(1 + distance), with -1 for a miss, but
atmospheric integration must use the primary RGBA32F hit distance. Half-float
log depth jumps by kilometres in space and caused visible concentric atmosphere
bands. Do not use this legacy alpha channel as a geometric integration limit.

The orbital frame adds two vec4s to the shared JS/WGSL/Rust uniform ABI (432 bytes).
CPU doubles provide radial direction, camera radial offset from the torus
centerline, axial height, and arc phase modulo 100 m. The shader evaluates the
same curved tube near and far, in annular-cylinder/slab bounds; it no longer
switches between a local cylinder, a 12-step march and an ill-conditioned quartic.
Normals use the small tube cross-section rather than the planetary quartic gradient.
Nearby ribs are solid annular beams attached to the 25 m wall, not planes at 22.5 m.

Post projection matches primary rays: screen coordinates are normalized by
viewport height, not independently by each axis. `rayYSign` explicitly preserves
the current browser (-1) versus native (+1) primary-ray convention.

## Regression Checks

```text
npm test
node native/tools/validate-pro-passes.mjs
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native
npm run build
npm run dev
```

Open `http://127.0.0.1:4173/tests/planet-precision.html` on a WebGPU adapter.
It runs production WGSL, writes/reads the actual hit/effect texture formats,
and compares with double-precision reference values. Cases cover Moon/Earth/Sun
radii, 1.5 cm to 10,000 km altitude, secondary origins, inside/outside, horizon
misses, a rotated reference frame, and primary/post projection agreement.
These radii are numeric stress tests, not implemented extra game bodies.

For repeatable visual/performance checks use `/?qa=planet-shadows` locally.
It fixes camera, daylight, objects and simulation, leaves motion blur enabled,
and disables temporal blending/frame generation/handheld/DOF. It does not write
preferences; follow the visible return link to resume the normal game.

Additional frozen views: `/?qa=planet-space`, `/?qa=orbit-near`,
`/?qa=orbit-far`, `/?qa=orbit-inside`. QA waits for reflection/glass pipelines,
so a temporary direct-only fallback is not mistaken for a finished render.
`/tests/orbital-precision.html` runs production WGSL intersection/normal/rib tests,
including tangential travel, the old 300 m transition, and the far side of the ring.

Node tests exercise the production post-uniform assignments at offsets through
one astronomical unit and check the hit-buffer format contract. Native build
validates every currently generated WGSL file listed by the assembler, ignoring
stale files left in the generated directory.

GPU tests use absolute tolerances near the surface and relative tolerances far
away. Centimeter-level local detail does not imply centimeter distance precision
for a single f32 ray spanning millions of meters.

## Remaining Boundaries

This change does not replace character capsule/planar shadows, implement mesh
shadow acceleration or supply moving-object motion vectors. Glass transport still
uses the existing approximate thin/solid refraction paths, not a full hollow-shell
dielectric integrator. Subpixel far-ring coverage still needs dedicated filtering;
a physically 50 m tube cannot stay several pixels wide in a whole-planet view.
Global spherical texture UVs still need a separate local-detail mapping strategy
for high-frequency terrain materials. Full planetary grazing-ray robustness and
multiple-body rendering require additional cases and error bounds.

The stable-root method follows standard numerical practice; see
[PBRT: mathematical infrastructure](https://pbr-book.org/4ed/Utilities/Mathematical_Infrastructure).

## Verification On 2026-09-24

Orbital follow-up: reproduced concentric bands in the fixed space view, then
verified their removal using primary float32 depth. Torus near/far/interior views
were checked in the same Chrome tab. The interior view after the rib change gave
72.6 mean FPS over 300 intervals, median 16.60 ms and p95 16.80 ms (frozen QA,
not a gameplay or before/after benchmark). All glass/reflection pipelines reported
ready; the temporary direct-only gray fallback is not a valid reference image.
Root and rib iteration bounds are runtime uniforms to avoid large compiler
unrolling of nested scene traces. There is no complete grazing/subpixel coverage
proof, and moving-camera validation remains to be extended.

- NVIDIA/WebGPU in the existing Chrome tab: 42/42 numeric/texture/projection
  cases passed; two Node contract tests passed.
- Shader assembly, Naga validation of all active generated WGSL, native Cargo
  check and production browser build passed. Native GPU execution was not tested.
- The fixed exterior planet view shows continuous house/sphere shadows and
  reflections without the previous broad bands; no captured error-level console
  messages. Edge aliasing at the selected render scale is not removed by this fix.
- Fixed QA view, FOV 70, pixel-scale setting 2, no frame generation: 300 render
  intervals after 60 warm-up frames gave median 16.60 ms, p95 16.80 ms and mean
  73.3 FPS. This is a browser frame-interval sample, not GPU timestamp profiling
  or an apples-to-apples pre-change performance comparison. QA freezes simulation.
