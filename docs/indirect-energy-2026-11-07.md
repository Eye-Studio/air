# One-Bounce Sky Energy And Occlusion

## Shared Executing Change

The ordinary `indirect` pass now averages its four cosine-weighted secondary
radiance samples without the empirical 0.32 multiplier. Miss radiance no longer
has a 1.15 sky boost. For Lambertian response and PDF cos(theta)/pi, the outgoing
diffuse estimate is authored diffuse reflectance times the mean incident
radiance; the cosine/PDF factors already cancel. Previously a fully visible
constant sky contributed only 0.368 times that value.

Opaque secondary hits no longer add a fixed-direction sky term at weight 0.030
without visibility. A secondary hit returns emission or directly visible solar
light; a secondary miss returns atmospheric radiance from the ray origin.
This removes sky light leaking through opaque enclosures and avoids the full
atmosphere integration for that unoccluded hit-sky approximation. It is a
truncated one-bounce estimator, not recursive multi-bounce path tracing.

Implementation: `shaders/webgpu/ray-shading.js` derives the reviewed source
variant with strict single-site guards. `ray-pass-manifest.js` requests it only
for `indirect`. No resources, bindings, uniforms, sample counts or public
settings were added. Internal `physicalIndirect:false` controls this correction
independently of `pointDiffuseSky:false`; both false restore the predecessor
indirect policy before these two steps. Factory defaults and all other role
sources remain unchanged, preserving historical source pins/cache isolation.

## Evidence

`tests/indirect-energy.test.mjs` executes the actual generated estimator and
secondary-radiance branch bodies with equal-channel scalar radiance and
controlled ray outcomes. Constant visible sky returns albedo times radiance;
zero through four visible rays contribute zero through one of that value.
Occluded rays are included in the normalization, not discarded. A fully opaque
enclosure with Sun disabled issues no sky query and returns zero. Emission and
visible direct sunlight retain their multiplication order and energy.

These five tests plus point-origin and secondary demand tests: 19 PASS.
All four source-policy combinations are checked against exactly the three
reviewed edits; water/ring exclusions remain covered.
`node native/tools/validate-pro-passes.mjs`: eleven assemblies PASS, not GPU.
Existing admission remains opaque non-water/non-ring primary hits within 80m
with no packed line lights. The correction does not bypass those limits.

`cargo check --offline --manifest-path native/Cargo.toml --bin gl-native -j 2`
passed, including build-script Naga checks. `npm --ignore-scripts run build`
passed in 190.2 seconds, reusing SHA-verified geographic assets. No new world
data cook or public release; local bundle is `app.58d60c2d49.js`.
Full `node --test --test-concurrency=2 --test-reporter=dot tests/*.test.mjs`
completed with exit 0. The expanded policy-combination and water/ring checks
also passed in the final 19-test focused run.

## Limits And Required Acceptance

- The authored reflectivity-to-diffuse mapping is still heuristic, not an
  energy-certified material model. Constant-sky tests use reflectivity zero.
- Optional flat/hemi ambient still adds independent primary illumination;
  physical comparisons require ambient OFF (the current UI default).
- Secondary surfaces do not receive sky-lit interreflection beyond this bounce.
  Secondary dielectric transmission/refraction is not supplied by this estimator.
  Correctly visible sky through a narrow opening still has high variance at
  four rays. No analytic aperture integral, MIS or variance-reduction solution
  is claimed. Do not call this the completed doorway fix.
- The removed hit-sky query is a source-level cost reduction, not measured GPU
  time or whole-frame FPS. Ordinary browser/native image, day/night, narrow
  doorway/closed-room comparisons and performance acceptance remain open.
- Compatibility monolithic/reflection helper factories retain old policy;
  ordinary staged indirect is the newly selected consumer.

Independent Codex review confirmed cosine/PDF normalization and highlighted
ambient overlap, truncation and narrow-opening variance. No GPU review ran.

## Executed Numeric GPU Gate

`tools/indirect-energy-gpu.mjs` now executes exact production-selected
`secondaryBounceRadiance`, `pathMixBits`, `pathCosineSample` and `pathIndirect`
function bodies through official Dawn 0.6.2 on a hardware D3D12 adapter. Eight
controlled cases use colored sky radiance, colored albedo and zero through four
visible rays; closed white walls, emission, direct Sun and atmosphere OFF are
included. Geometry, environmental radiance and solar visibility are fixture
dependencies, NOT the actual planetary atmosphere/house. GPU energy validation
must not be described as atmosphere-origin or real-doorway acceptance.

One owned hidden job: child34732, exit0, wall0.740s; 6GiB job memory cap,
120s wall, 4GiB available-memory floor, 256MiB output cap. The runtime did not
change driver, TDR, security, clock or counter-access settings. No job remains
running. Wall time is not GPU pass time or FPS. Adapter receipt is D3D12 driver
32.0.16.2114; fallback adapters are explicitly rejected by the runner.

All 64 current readback floats match independent analytic expectations within
2e-6. The deliberate old `.32*1.15` energy-bias control fails comparison, and
omitted dispatch retains all64 poison values for both pipelines. GPU validation
scope and uncaptured errors are empty. Exact WGSL, binary planes and report are
in `docs/evidence/indirect-energy-gpu-20261107/`; current WGSL SHA-256 is
`e20b2e03276482001526dc47d279fcd29a98d6a464f1c21fe5856efd9d666cc3`.

`tests/indirect-energy-gpu-fixture.test.mjs` checks production function identity,
all retained source/binary/receipt data, and stale/nonfinite/biased negative
controls. It does not rerun a GPU by default. Full renderer images, real sky
core at different origins, repeated-dispatch stability and performance remain
separate open gates. No production deployment was performed by this QA step.
