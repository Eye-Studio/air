# Atmosphere lookup direction (proposal, not implemented)

## Primary References

- [Hillaire2020 paper](https://sebh.github.io/publications/egsr2020.pdf):
  physically based ground-to-space rendering using low-dimensional lookup
  tables, with an approximation for multiple scattering.
- [Author's companion implementation](https://github.com/sebh/UnrealEngineSkyAtmosphere):
  reference comparison with Bruneton and a path tracer; repository lists MIT
  licensing. This is the research companion, not unrestricted access to the
  complete Unreal Engine source or proof of our own integration.
- [Bruneton2017 implementation and tests](https://ebruneton.github.io/precomputed_atmospheric_scattering/):
  reference units, parameter mappings and numerical/CPU-GPU validation.

No upstream source is copied here. Verify licenses/attribution before any
future import. The design below is an Air-specific inference, not a quoted
upstream implementation or an established performance result.

## Air Integration Boundary

Current `shaders/webgpu/ray-atmosphere.js` evaluates12view samples and four
solar optical-depth samples at each illuminated view sample. Each secondary
Glass miss can invoke this closure. `heightAboveGravityBody` in
ray-intersections.js computes stable radial height relative to the camera;
the density is spherical, while `opticalDepthToSun` also performs an actual
gravity-body visibility query which can include terrain. Do not conflate them.

First bounded experiment should replace ONLY the smooth spherical optical-depth
integral with a shared2D table indexed by radial height and solar zenith cosine.
Keep terrain/planet visibility queries separate, and preserve the blocked
sentinel, shell interval, physical units, Rayleigh/Mie extinction, phase and
view integration. A table must not turn terrain-blocked sunlight on.

Use the same WGSL producer/consumer and explicit immutable resource descriptor
on browser/native; do not introduce a JS-only model or separate HLSL formula.
Key residency by body radius, atmosphere thickness and density-profile inputs;
coefficient changes need not rebuild an optical-depth-only table if applied
after lookup. Future multiple bodies require independent keys, not an Earth
singleton. New tables publish atomically; an unready table retains the current
integrator rather than changing requested atmosphere settings.

Do NOT reuse a camera-centered sky-view texture for arbitrary reflected or
refracted origins. Such origins need position-correct queries; a single-screen
sky lookup is not automatically a physical secondary-ray solution. Multiple
scattering is a separate feature, not a silent change in this optimization.

## Required Experiment Gates

1. CPU double-precision oracle and actual WGSL query comparison over altitude,
   grazing angles, terminator, inside/outside shell and orbital viewpoints.
2. Explicit interpolation-error budget in linear transmission and HDR color,
   with high-sample reference as well as current12x4 rendering. No claim of
   bit-exactness for a sampled/interpolated table.
3. Horizon/blocked classification must remain separate; no bilinear filtering
   across blocked sentinel values. Check polar and huge-world translations.
4. Keep an actual toggleable reference path for paired/reverse GPU cost and
   image checks. Include missing/stale-table and changed-body negative controls.
5. Test arbitrary Glass ray origins, ground haze, orbital limb, dusk/night and
   cloud/terrain occlusion. Tables must not remove cloudy atmosphere or eclipse
   behavior to make timing pass.

Resolution, precision/format, horizon mapping and acceptable error are NOT
chosen yet. In particular raw optical depth can exceed half-float range; do
not select R16F without a measured representation/error analysis. No startup,
FPS or visual acceptance follows from this proposal.

## Implemented CPU Experiment

Successor GPU implementation and its separate acceptance boundaries are in
`atmosphere-optical-depth-gpu-2026-10-29.md`. The absence statements below
describe this earlier CPU-only checkpoint, not the current isolated prototype.

`tools/candidates/atmosphere-optical-depth-lut.mjs` is now a diagnostic CPU
prototype; no renderer imports it. It computes stable double-precision radial
height/path length, stores256x64Float32 optical depths (64KiB), and uses a
horizon-relative cosine coordinate plus square-root height parameterization.
Blocked spherical queries return null before interpolation; this is NOT the
actual dynamic terrain-visibility query, which must remain separate at runtime.
Model radius/thickness/scale height are explicit, not a global Earth texture.

Actual six CPU tests in `tests/atmosphere-optical-depth-lut.test.mjs` pass;
raw output: `evidence/atmosphere-optical-depth-2026-10-28/cpu-tests.txt`.
The independent analytic vertical exponential validates the dense quadrature.
For radius6371000m/thickness100000m/scaleHeight8500m, the FOUR-point vertical
optical depth is28.6469% below the analytic value. This is one depth witness,
not28.6% image/color error or proof that every viewing angle is wrong.

At the same four-point source quadrature,8192seeded radial queries over four
RGB/extinction cases give maximum absolute transmission interpolation error
0.00131741. A128sample table versus16384sample integration over110structured
altitude/grazing/zenith cases (four extinctions each) gives0.00064531. Both
meet the declared experimental0.002absolute transmission budget on those
fixtures. This budget is a diagnostic target, not whole-image acceptance.

No WGSL table generator, resource ABI, interpolation-precision GPU check,
terrain/eclipse integration, visual regression, measured FPS or startup gain
exists yet. The high-quadrature table intentionally does NOT reproduce the
biased four-point source exactly; any production adoption requires separately
accepted physical-reference and end-to-end image/energy gates. No active
shader code or requested atmosphere settings changed in this CPU experiment.
