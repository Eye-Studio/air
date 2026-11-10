# Smoke Source Transmission Follow-up

User reports white smoke after cutoff and an all-white astronaut at sunrise.
Public e11d2d3a4 JS and148290-byte WASM were independently rechecked;
the remote WASM matched the previous release. Do not blame this report on a
stale server or call the broader character/exposure issue fixed.

Confirmed omission: smoke source radiance tested only geometric planetary
eclipse. An elevated cloud can see the Sun below the ground horizon through
a long dense atmospheric column, yet previously received unattenuated white
solar illumination. That is not equivalent to deep geometric night, which the
previous isolated test already covered.

## Implementation

Shared Rust rocket_plume::shade_smoke_particles_in_air now optionally integrates
a bounded eight-midpoint exponential spherical Sun column, H8500m and atmosphere
extent100000m times the actual scene thickness scale. Uses the renderer's
Rayleigh RGB (5.802,13.558,33.100)e-6/m and Mie5e-6/m, scaled by scene density,
then Beer transmission before HG scattering. No constant night/source floor.
This is a small numerical column approximation, NOT an analytic closed-form
multiple-scattering atmosphere or a fluid solver.

Browser WASM and coordinator native source call the same function with their scene
settings. The selected public release does not promote the newer native host.
Legacy shade_particles/shade_smoke_particles entrypoints retain their ABI and
no-air behavior; new shade_particles_in_air is additive. The browser kernel
requires the new binding explicitly. New paired JS/WASM is152513bytes.
Rocket rigid composition now rejects smoke without a shared lighting adapter
instead of silently uploading white albedo. Flame-only test adapters remain valid.
Billboard shader, bindings, coverage, persistent lifetime and particle cap unchanged.

## Evidence And Limits

Actual WASM low-Sun test:2km cloud, Sun elevation-1degree, zero plume emitters.
Geometric Sun remains visible; air reduces red by>20x and suppresses blue further.
Density0/disabled atmosphere preserve the bare source; disabled Sun is exactly0.
Opacity remains unchanged. Selected focused tests22PASS/1skip, WASM ABI50PASS;
native rocket tests10PASS/2GPU-ignored. Native window not tested.

Actual production plume pass128x128 D3D12, compile102.20ms, errors0. Raw center
before air(.080750,.083069,.084839), after(.013466,.012085,.011986), over .08 grey.
Night-cutoff smoke source remainsRGB0, with opaque attenuation of the background.
Viewed retained before/after PNGs. This is NOT the user's game screenshot,
whole-game FPS or proof that every cause of the reported white appearance is gone.

Archive docs/evidence/rocket-smoke-air-20261110/gpu.zip:71747bytes,
SHA2568d612e4e3264acbb5c9084dfa26d6a368650c54df4174d7032fb6da837b21d48.
Tests reconstruct source colors and raw F16 centers. View-to-cloud air in-scattering,
smoke self-shadowing, general source occlusion and astronaut/terrain sky-irradiance
agreement remain OPEN. New shadow-query graph is separate and not yet game-active;
this publication must not claim to fix NVIDIA33% startup.
