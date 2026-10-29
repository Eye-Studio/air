# Atmosphere Reference Check

Consulted primary material while the current GPU compiler continued; no new
renderer method or third-party source was copied/activated in this step.

Epic documents separate sky-view, aerial-perspective, transmittance and
multiple-scattering lookup resources rather than repeating complete integration
at every screen pixel. It also documents ground/space tradeoffs and quality
artifacts: [Sky Atmosphere](https://dev.epicgames.com/documentation/en-us/unreal-engine/sky-atmosphere-component-in-unreal-engine),
[controls](https://dev.epicgames.com/documentation/en-us/unreal-engine/sky-atmosphere-component-properties-in-unreal-engine).

Hillaire's author-published [reference project](https://github.com/sebh/UnrealEngineSkyAtmosphere)
is MIT-licensed and accompanies the2020 paper; it is not the complete current
Unreal Engine source tree. Its
[ray-march implementation](https://github.com/sebh/UnrealEngineSkyAtmosphere/blob/master/Resources/RenderSkyRayMarching.hlsl)
samples solar transmittance by altitude/zenith and treats planetary/opaque
visibility separately. Those source paths were inspected, not built or ported.
The full36MB paper could not be fetched by the web reader; no full-paper review
is claimed.

Air inference, NOT an implemented result: our sky-view-only LUT leaves bounded
surface aerial perspective and nested solar integration expensive; the measured
space regression also shows why unconditional LUT production is wrong. If the
exact relief certificate is insufficient, next decompose those remaining
integrals/admission dependencies, preserving real DEM/character occlusion and
controlled error. Do not start that rewrite before closing the current paired
certificate run, or claim Epic's technique proves Air performance/quality.
