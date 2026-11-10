# Daylight Stellar Radiometry

## Follow-Up Report: Daytime Stars Still Observed

The latest user report remains OPEN, not disproven by earlier controlled GPU
evidence. On continuation, public and local build-info both reported runtime
f6d511377; the local app bundle includes radiometric-v2. Eight focused
policy/host/archive tests passed. This does not identify the user's loaded
scene, settings, uniform values, exposure or already-open tab's bundle.

Independent source review (Epicurus, read-only, closed) traced ordinary browser
startup through app/createRHI/WebGPU/pro-pipelines and found no active raw-star
provider bypass. Boot preview outputs hit albedo/black misses; pending glass
copies existing lit color. The dormant public facade `shaders/webgpu.js`
uses raw source factories, but no application caller was found. Late-raster
atmosphere uses raw factories only for pruned surface evaluation, not sky.
Do not change these dormant paths and call that a fix for this report.

No browser interaction occurred: user explicitly requires existing Chrome tabs
to remain untouched. Next obtain the actual scene/frame settings and loaded
revision (or a matching reproducible snapshot) before changing atmosphere or
exposure. A height/daytime star mask is not a substitute for radiometric sky
composition. Runtime screenshot acceptance and the reported defect remain open.

## Runtime Policy

`EngineRayPassManifest.createRuntimeRaySourceProvider(rawRay)` selects the same
`radiometric-v2` factory policy for WebGPU RHI and native export. It clones the
provider once per host, preserves input/options, and forces current stars,
scalar sky and cooperative compositor. No new UI setting, pass, binding,
texture, atmosphere integration or platform shader copy.

Raw factory defaults retain the illustrative revision only for old receipts.
Historical source reconstruction reverses exact reviewed changes without
repinning archives; it is not runtime behavior or new GPU qualification.

`ray-stars.js` uses the engine's reference solar irradiance at 36 units and
IAU 2015 B2/B3 zero-magnitude bolometric irradiance 2.518021002e-8 W/m2 relative
to nominal solar irradiance 1361 W/m2.
[Official resolutions](https://www.iau.org/static/resolutions/IAU2015_English.pdf).
The authored radial kernel integral is .3*pi*r^2; existing UV scales and
small/big weights give radiance scale ~8.642821757e-6. Increasing-edge
1-smoothstep replaces the current policy's undefined reversed-edge smoothstep.

This calibrates an authored PROCEDURAL field, not a stellar catalog or spectral
photometry. Equatorial solid-angle normalization, polar sampling, colors,
population and pixel-footprint PSF remain approximations. No brightness floor,
altitude/day-night mask or exposure compensation is added.

`ray-sky.js` removes the 55% geometric Sun-disk fade in the current policy.
Hiding only the Sun behind a house no longer restores star brightness. Stellar
energy, view transmission and in-scattered sky compose in linear HDR; existing
exposure/Reinhard/gamma remain unchanged. Day stars lose display contrast while
night/high-exposure space stars retain energy.

Actual glass/specular/glossy miss leaves call shared getSkyColor and receive
the same fix. The audit's simplified reflectionSkyColor helper is NOT called
by active manifest chunks; its presence did not prove a displayed reflection
bug. No duplicated heavy atmosphere closure was added to a star/reflection loop.

## GPU Evidence

NVIDIA RTX 3060 Ti/D3D12, owned child 28796: exit 0 in 1.497 s. Four pipelines
(legacy, current, star-free reference, resolved atmosphere) render seven
256x128 sphere-atmosphere views using actual shared star/sky/atmosphere/display
WGSL. No terrain, mesh, local fog or complete game UI is represented here.
Images inspected; user Chrome/tabs untouched.

Maximum 8-bit star contribution relative to star-free sky:

| View | Legacy | Current |
| --- | ---: | ---: |
| Ground day | 89 | 0 |
| Ground day, Sun disk occluded | 116 | 0 |
| Ground night, exposure 160 | 255 | 17 |
| Twilight, exposure 4 | 228 | 1 |
| Orbit 200 km, exposure 160 | 254 | 19 |
| Vacuum, exposure 160 | 254 | 19 |
| Thin atmosphere | 171 | 1 |

Scalar/resolved display pixels agree. Occluding only the Sun disk leaves the
current off-disk sky byte-identical. Raw stars are nonzero in every case;
therefore daytime invisibility is not a forced zero. The verifier checks raw
HDR/display/PNG data, source-energy ratio, frame/exposure inputs and GPU errors.
Tests reject invented contrast and compare executed functions to runtime factories.

Archive `docs/evidence/stellar-radiometry-20261110/gpu.zip`: 2,457,419 bytes;
SHA256 `c2fd6af655ae195641ed1f9fe71d5815165bbcf36d1bb277b1acaf02b6d349eb`.
This does not establish ordinary browser/native-window appearance or game FPS.

## Integration Gates

Focused policy/host/evidence: 8 PASS. Worker validates native/RHI routing and
unchanged 188-file historical hashes. Initial root suite found six historical
manifest-authentication failures; exact reviewed reversal fixes them without
changing old pins. Targeted historical 18 and tick 9 tests PASS.
Selected clean-main suite: 3496 tests, 3455 PASS, 41 skipped, 0 fail, 71.579 s.
Final root/native and actual release results belong in the handoff/release record;
do not infer publication or full-goal completion from these checks.

Final root checks: 6558 tests, 6520 PASS, 38 skipped, 0 fail in 298.913 s
(`.air-agents/stellar-full-tests-final-20261110.log`); then serial offline
gl-native Cargo check PASS in 36.46 s with 58 existing warnings. Selected
native-export tests with the real Naga validator: 6 PASS, no skips, 13.785 s.
Selected commit `5d7cdb86d` is built separately from the research checkout;
publication still requires its own successful build/CI/public delivery receipt.

Clean selected build completed in 109.5 s: runtime
`5d7cdb86d63bac2a59350ef7d52e196eb5f2f03d`, app.feacaf51a0.js, unchanged
character.f7a5935e32.js and styles.be87a848e6.css. Pushed to main once;
Deploy 42799239897 completed successfully. Public strict HTTPS delivery
verification passed for the exact runtime revision, HTML, bundles and UI assets.
Local HTTPS4173 now serves the selected revision and passed strict certificate,
HTML, bundle and UI-asset verification (`node --use-system-ca`). Old bundles
were retained; no user tab reloaded. The old listener was absent, so one hidden
HTTPS helper was started (helper6236 / Node20136), not a duplicate listener.

Durable delivery receipts: `docs/evidence/stellar-release-20261110/` contains
CI job/step results, build metadata and independent public/local verification.
These verify delivery, not full-game image quality or FPS. Existing browser tabs
were not reloaded. The broader platform/performance goal remains incomplete.
