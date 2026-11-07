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
