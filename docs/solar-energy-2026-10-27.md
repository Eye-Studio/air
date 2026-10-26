# Clear-Air Solar Energy Convention

## Derivation And Shared Implementation

The surface used `0.06 * sunIntensity`, secondary diffuse used0.055, while
clear-air scattering multiplied the same intensity by2.20 despite already
normalized phase functions. These were incompatible relative energy scales.

Keep the existing primary white Lambertian normal-incidence reference:

```
L_white = 0.06 * max(I, 0)
E_sun = pi * L_white
L_diffuse = rho * cos(theta) * E_sun / pi
```

The radiance/irradiance relation follows the Lambertian BRDF normalization,
not a new hand-selected brightness gain. See [PBRT Lambertian reflection](https://www.pbr-book.org/3ed-2018/Reflection_Models/Lambertian_Reflection).
Volume phases are distributions normalized over solid angle; see
[PBRT phase functions](https://www.pbr-book.org/4ed/Volume_Scattering/Phase_Functions).
Air's camera-ray/sun direction convention differs from PBRT's both-outgoing
convention; its existing forward-HG sign is retained, not blindly copied.

`ray-header.js:createSolarUnitsWGSL` supplies the same pure units chunk to
primary/secondary shading and clear-air scattering. Secondary diffuse now uses
the primary0.06 reference instead of0.055, an intentional9.09% change. This is
relative engine radiometry, NOT SI solar calibration or measured irradiance.

In `ray-atmosphere.js`, both sun and view paths use `betaR + betaM` extinction;
the prior sun-only0.35 Mie factor is removed. Sun optical depth now sums all four
midpoint samples instead of only three of its four intervals. Within each of
the existing12 view samples, integrate the locally constant source exactly:

```
T_segment = exp(-sigma_t * density * ds)
L_segment = (sigma_s * phase / sigma_t) * (1 - T_segment) * E_sun
L += T_view * T_sun * L_segment
T_view *= T_segment
```

`ray-ambient.js:sunAtmosphereColor` uses that same extinction convention.
No render pass, binding, texture, optional compile stage or frame copy was added.
There is one extra sun-density evaluation per optical-depth call; full frame
cost has NOT been measured, so this is not a performance claim.

## Verification

`tests/solar-energy-gpu.html` executes the actual shared units/atmosphere/
sun-transmission WGSL on WebGPU against an independent analytic homogeneous
slab reference. Twelve cases pass: lengths0..100km, solar path0..100km,
intensity0/-1/36/72, zero density and disabled atmosphere. Max relative error
0.000152634; captured GPU errors0. Geometry, density and body occlusion are
deliberately stubbed for that analytic test; it is not a full planet oracle.
Full output: `docs/evidence/solar-energy-2026-10-26/gpu-reference.txt`.

`tests/atmosphere-phase-normalization.test.mjs` independently integrates the
actual factory coefficients with4096 CPU midpoint samples. Rayleigh/HG are
finite, positive, normalized and forward for positiveg; a double-normalized
mutant is rejected. This CPU proxy is not WGSL execution. The original Cursor
draft timed out without a final report; coordinator reviewed/promoted it and
executed the tests. No paid retry or completed-agent acceptance is claimed.

Historical transport emitter checks retain all eight original SHA oracles.
`tests/helpers/solar-energy-history.mjs` restores only explicitly reviewed,
SHA-pinned solar function changes from baseline9b07bce9 for those old oracles;
duplicate and unrelated mutations remain visible. Numeric direct/glass/specular
fixtures include the ACTUAL units factory, not a duplicated substitute gain.

Shared native planet-atmosphere GPU controls passed on Vulkan11.81s and
DX12 69.69s; surface/limb ON/OFF/thickness and A/B/A controls are retained.
Executed result excerpts are `native-{vulkan,dx12}.txt` in the same evidence
folder. Offline all-targets/native-jolt check plus active generated-WGSL Naga
passed in11.17s. Existing native window was NOT restarted and therefore does
not prove that ordinary running window has loaded these new shaders.

Local Alps unexposed HDR was0.109 versus the earlier full-atmosphere0.762.
The later Himalaya comparison at28N/86.9E/20km is0.720 versus published9a7d25e5
1.20; both had atmosphere ready/reflections compiling and missing new photo
children. Local/public origins can retain different camera settings, so this
is supporting observation, not a controlled all-settings photometric A/B.
Images remain soft/indistinct. This does NOT establish accepted detailed
terrain, photography, optical quality or foreground FPS.

## Remaining Limits

The12/4 exponential-atmosphere quadrature remains approximate. Thin-segment
`1-exp(-tau)` still has f32 cancellation; the explicit analytic tolerance
above is not a proof for every path. Composition still uses scalar alpha from
RGB transmission luminance, not full spectral/RGB transmittance. Clouds retain
artist gains/empirical terms, and the standalone character raster model has
separate calibration. Multiple scattering, ozone/spectral absorption, sunset
surface sky-light transport and universal native/web photometric parity remain
open. Do not describe this as calibration of all lights or all media.

The same release also separates permanent geodata into a stable final Docker
layer before frontend files. Docker removes ONLY its generated dist pack after
validation, then copies that verified pack directly from the terrain stage.
Normal local dist remains complete. Warm cache/upload behavior requires CI
evidence; layer structure alone is not a measured deployment-speed result.

## Public Release08c4d702

Runtime08c4d702b3a28c33667bd4f6ea12d1a8dae97017 is PUBLIC VERIFIED.
Actions40412903483 succeeded on fsaint-vps-2: build job121887867801 ran
22:30:10Z..22:32:44Z; deploy121889022374 finished22:33:17Z on2026-10-26.
BuiltAt22:30:54.461Z, app.0b98bf2474.js. Exact HTTPS release/UI/bundle and
public pinned manifest/eight-tile checks pass. Actual public Himalaya28N86.9E
20km now reports MeterHDR0.720, matching the local candidate, Jolt/fine52/11/
6772.3m/waits0 and errors[]. Screenshot/state are `public-*` in the evidence
folder. Photo children still0/4 and the image remains soft/indistinct. This
does NOT close visual geography or foreground performance acceptance.

The terrain preparation stage was actually CACHED on this shader-change build;
`ci-terrain-cache.txt` retains the executed job witness. It did not redownload
or recook the946MB pack. Whole build took154s versus621s for the earlier cold
build, not a controlled hardware benchmark. The new final-data COPY layer was
created in this run; its reuse on a later real feature update is not yet measured.
After verification, the existing browser tab was returned to the public menu.
