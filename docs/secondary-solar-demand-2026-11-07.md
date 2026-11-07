# Secondary Solar Demand

## Change

`shaders/webgpu/ray-shading.js::secondaryBounceRadiance` now respects the same
Sun enable and intensity thresholds as primary surface shading. It computes
`indirectSunVisibility` only with Sun enabled, intensity above 0.001 and surface
cosine above 0.0001. Atmospheric transmission is evaluated only after visibility
is known and only when visibility is not exactly zero. This keeps nonzero,
negative and nonfinite visibility behavior visible rather than introducing a
new epsilon or silently converting invalid values into a blocked ray.

This removes a redundant atmospheric extinction query for blocked/disabled
secondary sunlight. It changes no scene ABI, resource owner, bounce count,
sampling distribution, miss emission, sky coefficient or indirect normalization.
The direct expression's multiplication order is unchanged. The sky term remains
independent of the direct Sun switch, preserving the existing atmosphere policy.

## Checks

- `node native/tools/validate-pro-passes.mjs`: all eleven pass sources assemble;
  this is not shader compilation or GPU execution.
- `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native -j 2`:
  PASS; build.rs validates 21 shared staged, 108 native profile and five atomic
  modules plus shared auxiliary shaders with Naga. Existing warnings remain.
- Focused historical/solar tests: 39 PASS, one optional standalone-validator
  test skipped, zero failures before the final two additional demand tests.
- Final `node --test tests/secondary-solar-demand.test.mjs`: eight PASS.
  Actual generated branch text is executed with equal-channel scalar radiance
  to check call order and suppression. This is a CPU branch oracle, not GPU
  arithmetic equivalence or a timing measurement.
- The tests also compare exact selected dependency source for trace, direct,
  resolve, output and atmosphere entrypoints before/after the reviewed function
  change. Raw unpruned module bytes may still change and invalidate caches.
- Historical source projection adds an exact whole-function test-only inverse
  in `tests/helpers/secondary-solar-history.mjs`. Frozen hashes stay unchanged;
  mutations of the guard, cosine threshold and sky coefficient are not hidden.
- Full `node --test --test-concurrency=2 --test-reporter=dot tests/*.test.mjs`:
  exit 0. The two latest focused additions were also run separately (eight PASS).
- `npm --ignore-scripts run build`: exit 0, 188.4 seconds. Existing SHA-verified
  BMNG pyramid was reused; this is production bundling/asset copying, not a new
  terrain/imagery cook. The dist is marked local changes, not a public release.

## Open Acceptance

No ordinary-browser visual test, native GPU dispatch comparison, compile-time
benchmark or whole-frame FPS measurement was performed for this change.
It does NOT fix the dark doorway by itself. Existing sky evaluation still uses
the camera origin, secondary hit sky is a fixed-direction approximation and
indirect normalization is suppressed. Correct extended-atmosphere irradiance
weighted by actual geometry visibility remains required, not an ambient boost.
No runtime deployment is established by this document.
