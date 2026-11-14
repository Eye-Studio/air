# Rocket Fixed-Clock Atmosphere Control

Same live Chrome tab/device, UTC2026-11-14T13:00:00.000Z frozen, camera406.389m,
788x531 internal /1577x1063 display, scale2, mono/free, schema4 point-pair ready.
No parallel GPU job or navigation during the ON/OFF/ON control. Rocket stopped,
no flame/smoke. Detailed terrain and imagery remain resident in all captures.

| Capture | GPU median/P95 ms | Atmosphere median ms | Direct median ms |
| --- | --- | --- | --- |
| fixed-clock-ready | 34.9307 /39.4559 | 11.7965 | 6.9468 |
| fixed-clock-atmosphere-off | 19.2020 /21.4663 | 0.0655 | 2.9491 |
| fixed-clock-atmosphere-restored | 35.3894 /37.8208 | 11.5343 | 6.8813 |

Raw exports are under `evidence/rocket-ui-recheck-20261114/`; each120samples,
core/reflections/relief ready, zero pending pipeline builds. Console error query
was empty before the control. Atmosphere restored ON, settings closed afterward.
Two tests in `tests/fixed-clock-runtime-evidence.test.mjs` check source-clock
progression and this control, including identical view context, retained schema4
and the observed timing direction. Tests authenticate observations, not a fix.

The full ready export retains109 API records, not a truncated startup sample.
This run confirms atmospheric transport contributes about16ms at this view;
it does NOT prove that all overhead is inside the atmosphere pass: Direct also
changes. Autoexposure/aperture can respond to the different image. This is not
a randomized repeated ABBA trial, a controlled GPU-clock benchmark, every Sun
angle, the remote user's3FPS case or any demonstrated speedup.

Earlier same-view UI observations before schema4 publication were about20ms,
atmosphere4.3ms, Direct4.1ms. Those intermediate values are UI observations,
not synchronized raw exports or a standalone accepted terrain A/B experiment.

Next target: shared atmospheric Sun/body visibility, including surface incident
transport. `shaders/webgpu/ray-atmosphere.js` performs canonical body visibility
inside each of12 atmospheric samples. Do not disable terrain/atmosphere, reduce
quality or promote old rejected field/query variants to claim this cost fixed.
Retain first-exhaust illumination and shared browser/native source contracts.
