# Bright Source Presentation Bounds

## Defect And Repair

The final shared blit accepted infinite values from `rgba16float` frame
targets into filtering and `x/(1+x)` display transfer. Weighted infinity can
become NaN, which the transfer replaces with black. An actual controlled
infinite ring around a finite bright disk reproduced a dotted dark contour
under cubic upscale plus AA. This is a confirmed presentation failure, NOT
proof that the user's Sun frame contains infinite radiance.

`shaders/webgpu/blit.js::presentationRadiance` now bounds presentation inputs
to the finite binary16 range, 0..65504, before cubic accumulation and AA
luminance/directional filtering. Positive overflow displays as saturated light;
existing NaN channels still resolve explicitly to zero. This changes neither
physical source radiance, exposure, HDR scene computation nor render resources.
Ordinary browser and native exports consume the same factory; no new pass or
feature toggle is introduced. Valid nonnegative binary16 input is unchanged.

## Executed Evidence

`tools/bright-source-presentation-gpu.mjs` renders actual shared blit WGSL on
Dawn/D3D12. A neutral disk, line and maximum-finite disk are each tested with
linear/cubic reconstruction and AA off/on. Before/after all twelve resulting
RGBA8 frames are BYTE-IDENTICAL, with no pixels darker than the background.

An intentionally invalid infinite-ring input is a separate negative control.
Before the repair, below-background pixels in linear/no-AA, linear/AA,
cubic/no-AA and cubic/AA were 1216, 1118, 0 and 94. After: 0 in all four modes.
The dotted cubic/AA image was visually inspected before and after. No DOF,
scene transport, ordinary browser frame, Metal or FPS is qualified by this test.

First diagnostic child23312 failed before pipeline creation because Dawn's
override constants require numeric 0/1, not JavaScript booleans. Fixed harness
child26536 exited0/0.652s before repair; child12892 exited0/0.667s after repair.
Both successful runs have no GPU validation/device errors. Durations are not
performance benchmarks. Failed and successful raw runs remain under `.air-agents`.

`tools/pack-bright-source-presentation-evidence.mjs` verifies uploaded binary16
inputs, source factory/generated WGSL, every output and reported measurement.
It checks twelve exact finite comparisons and rejects rehashed dark pixels.
Archive `evidence/bright-source-presentation-20261110/gpu.zip`: 53849 bytes,
SHA256 `37feea9d70ca22c8016aa24cd19fc8df746146e4da80564e078f980d025eb7a7`.

```text
node --test tests/bright-source-presentation.test.mjs tests/spatial-upscale.test.mjs
```

The reported user frame came from local HTTPS4173, ISO100/f6.9/height0.23m.
Its dark Sun rim is away from the crosshair; it is not classified as a cursor.
Daytime stars are also visible. The scene's loaded revision and intermediate
HDR/DOF state remain unobserved. Recheck the actual view after delivery; if its
rim remains, isolate the upstream sky/DOF producer rather than claiming this
controlled repair solved it. Ground daytime-stars reproduction stays OPEN.

Clean selected release suite: 3512 tests, 3470 passed, 42 skipped, zero failed,
55.767 s. This is not ordinary browser/Metal acceptance. The selected change
excludes all unrelated secondary-origin and other research branch experiments.

## Delivery
+

Selected runtime `f8e99a042bcb008358ae42782a1f690dabbab7d4` built clean in
119.6 s: local `app.731746cb03.js`, unchanged character/styles. It was pushed
once to main. Production Deploy42857321414 completed SUCCESS. Independent
trusted HTTPS verifies the same revision, landing/game HTML, five bundles and
four UI assets. Public app.41a7127f96.js differs from local only through the
normal separate obfuscated build. Public receipt:
`evidence/bright-source-presentation-20261110/public-delivery.json`.
Do not repeat successful deployment or Telegram/network checks.

LAN4173 now independently passes trusted HTTPS revision, landing/game HTML,
all five bundles and four UI-asset validation. Bundles were copied before HTML,
then build-info last, preserving old immutable bundles/assets and the existing
server. No browser tab was touched. Receipt:
`evidence/bright-source-presentation-20261110/local-delivery.json`.
Root focused source/archive/Naga tests: 18 passed, no failures/skips. The user
has been asked to refresh manually and confirm their original Sun/lamp view;
that visual acceptance is still pending.
