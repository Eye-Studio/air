# Daylight Stellar Radiometry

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
