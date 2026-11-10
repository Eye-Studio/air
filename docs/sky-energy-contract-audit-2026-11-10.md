# Sky Energy Contract Follow-Up

Follow-up implementation and independent source-disable GPU checks:
`solar-source-toggle-2026-11-10.md`. The source audit below is historical;
the chromatic background contract remains open. The toggle correction does
not establish the reported Sun-enabled daytime image's cause.

## Scope

Bounded Codex shader review (Tesla, closed), followed by coordinator inspection
of the actual factories and browser uniform packing. No GPU/browser operation
or runtime edit. This is not proof of the reported daytime-star image's cause.
The previous radiometric-v2 GPU evidence remains valid within its stated scope.

## Chromatic Background Extinction

`shaders/webgpu/ray-atmosphere.js::integrateAtmosphereSegment` integrates an RGB
`transView`, then exports only luminance opacity in its vec4 alpha. The ordinary
`ray-sky.js::getSkyColorInternal` multiplies every stellar channel by that one
scalar. Cooperative atmosphere output uses the same scalar contract, so agreement
between the two implementations does not test chromatic background extinction.

For optical depth100000 and density multiplier1, the authored betaR+betaM gives
transmission approximately(0.33953,0.15633,0.02215). Its luminance is0.19581.
Applying that luminance to a blue background transmits8.84times the component-wise
Beer value. This arithmetic is illustrative, not a measured game pixel.

Required next gate: actual scalar and cooperative GPU quadrature with a known
colored background, independently checked against component-wise Beer. Retain
RGB transmission through the producer/consumer contract without a second costly
atmosphere integration. Audit finite-surface, cloud, secondary and native users
before changing the vec4 output representation. Do not apply an altitude mask.

## Disabled Sun Still Scatters

Browser `app.js` packs enableSun separately from sunIntensity;
`rhi/webgpu-uniforms.js` preserves both values. The disk checks the enable flag,
but scalar atmosphere and `ray-atmosphere-cooperative.js` multiply scattering by
`solarIrradiance(u.sunDirIntensity.w)` without it. Sun glare in the sky function
also needs source-enable ownership checked, not just the disk branch. Native
packs these controls independently too.

Required next gate: fixed exposure and identical geometry, compare Sun-off with
the intensity-zero control for atmospheric in-scattering and observer glare.
Atmospheric extinction must remain enabled; stars and other light sources must
retain their own energy. Keep the calibrated solar-unit conversion pure: gating
that generic helper would incorrectly couple reference radiometry to the toggle.

## Limits

Neither finding establishes the actual user's scene, active settings, loaded
bundle, HDR frame or exposure. No new FPS, Metal/native-window or original-image
acceptance. Avoid another unchanged stellar probe: its always-enabled Sun and
shared scalar-alpha reference cannot distinguish these specific errors.
