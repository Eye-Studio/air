# Daylight Stars: Source Audit

Superseded implementation: `stellar-radiometry-2026-11-10.md`. Current runtime
source providers now use calibrated stellar energy; actual day/night/orbit GPU
checks pass. This original audit is retained as diagnosis, not release evidence.

Latest user reports stars visible from ground in daytime. No current screenshot
or controlled view packet is supplied. User Chrome/GROUND tabs must not be touched.
This is a source diagnosis, not a verified runtime fix or a newly deployed change.

## Current Sources

- `shaders/webgpu/ray-sky.js`: cameraSunFade=1-sunVisible*.55, hence at least45%
  of the authored star brightness survives even with fully visible Sun. The
  geometric sunVisible also contains local scene occlusion, so hiding the solar
  disk behind a building can restore star intensity despite a bright daytime sky.
- The same function adds stars*(1-atmosphere.a) to atmosphere.rgb. Extinction is
  present; claiming there is NO atmosphere calculation in primary sky is wrong.
  Atmospheric transmission alone does not establish daytime star contrast.
- `shaders/webgpu/ray-stars.js`: authored star peaks use .72 and1.95 without a
  documented radiometric calibration against the atmosphere/Sun/camera scale.
- `shaders/webgpu/ray-shading-reflection.js`: reflectionSkyColor adds stars and
  solar disk with body clipping, but NO atmospheric extinction/in-scattering.
  Check actual active reflection caller before attributing every reflected pixel
  to that simplified helper; source presence alone does not establish execution.

## Required Direction

Calibrate stellar energy and camera response in the SAME linear HDR units as
solar/atmospheric radiance. Preserve view-ray extinction, in-scattered sky,
exposure, tone mapping and local fog ordering. Remove the geometric disk-visible
55% multiplier as a substitute for that energy relationship. Do not simply hide
all stars whenever Sun is above the horizon: an observer above the atmosphere
still sees the sky differently, and real exposure matters. Environment reflection
must use a compatible atmosphere/stellar policy rather than an unattenuated
independent star field. Avoid adding expensive atmosphere ray marching per star.

Acceptance: ground day/night/twilight; Sun outside camera and occluded by a local
object; atmosphere disabled and reduced density; orbital observer outside/through
the atmosphere; explicit exposure changes; local fog; actual reflection path.
Need current-source GPU images and costs, browser/native compilation and a
selected production release. Historical exact-source GPU evidence must retain
its own source revision rather than silently repinning to changed star math.
