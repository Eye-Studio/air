# Managed SCN3 history with ordinary clock progression

Owned D3D12 child4752 completed exit0/180.704s. Same real RHI with dry source,
projectUniforms:true and managed SCN3 content/texture identity. No clock/tick
freezing hook. SixABBAAB cohorts,12warm/24measured each;144measured/72reuse.
Canonical-primary geometry only, raster Rocket explicitly excluded.

All124raw uniform words are retained. Only words3(time) and123(sample tick)
change across144measurements, strictly increasing; both are absent from the
51source-derived reachable lanes. All selected dependency lanes remain identical.
The descriptor is the actual prepared owner projection over primary trace and
pre-history atmosphere source, not a hand-authored runtime lane list.

All6stored HDR and display images are byte-exact across roles. GPU frame medians
8.060928ms canonical and6.619136ms candidate (~17.9% less in this observation).
Atmosphere medians1.507328ms canonical versus.065536ms completed history, stable
across all three cohorts per role. No GPU errors/fallback diagnostics.

## Interpretation And Limits

Independent review notes that the read projection covers primary+atmosphere,
not every timed lighting/post pass. Advancing tick can change sampling work
elsewhere. Thus whole-frame numbers are balanced normal-clock observations,
not a strictly identical-work causal comparison; atmosphere timing is narrower
attribution. Final HDR equality does not certify every intermediate measured
image. Both roles retain tracking/history allocation, not an untracked production
baseline. Camera, Sun, geometry and medium remain fixed; physical world/Sun
animation or camera movement can correctly invalidate the key.

No ordinary browser FPS, full raster/actor scene, moving reuse, native parity,
startup improvement or default activation claimed. Compile still dominates180s.
Next ordinary-host selected dry-source/scene admission and actual raster/actor
ownership, rather than another equivalent clock rerun.

## Reproduction

Use the managed cost command with fresh output and flags
AIR_ATMOSPHERE_SOLAR_HISTORY_RHI=1, AIR_SOLAR_HISTORY_MANAGED_RHI=1,
AIR_SOLAR_HISTORY_COST_RHI=1, AIR_SOLAR_HISTORY_NORMAL_CLOCK_RHI=1.
Archive evidence/solar-managed-clock-cost-rhi-20261114/gpu.zip includes terminal
owner, executed source provenance/driver/helper,144fulluniform samples, GPU/CPU
timings and6HDR/display pairs. Replay checks clock/tick progression, exact owner
projection, selected-lane stability, all HDR metrics, reuse and cost summaries.
