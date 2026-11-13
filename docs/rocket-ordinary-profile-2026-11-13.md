# Ordinary Rocket: actual browser GPU profile

This closes part of the missing ordinary-browser attribution, not the reported
production3FPS regression or the broad performance goal. Existing Chrome window
132696 was reused; no new tabs or other tabs were touched. Rocket was launched
through its existing menu, then this same local page was opened with the existing
framePerf/gpuPassPerf switches. No local dist rebuild or server restart occurred.

## Authoritative capture

`docs/evidence/rocket-ordinary-profile-20261113/single-point-compiling.json`
is the actual UI diagnostics download at2026-11-13T03:25:23.529Z.
SHA256cca554a43d792702071530bb9195c96cc3864c825f52e76f753e42d6c2ff37e7.
It retains120-frame rolling summaries, CPU-encoded view words, settings,
readiness, GPU timing capability and source asset paths. CPU staging is not GPU
readback or proof of completion; GPU summaries are the existing async timestamp
query measurements. They are not synchronized to one displayed screenshot.

Local build-info identifies dirtyd70e9c968bf00e3267d849f60dcf9c8870e18500,
built2026-11-11T17:44:22.059Z, app.4f4ba69ded.js/character.4dc695346c.js.
This is NOT current public main or the experimental volume candidate.
Window visible and focused;788x559internal/1577x1119display/pixelScale2,
ray solver/free camera/FOV70/height406.389m. Shadows/reflections/AA enabled,
DOF/GI/frame generation off. No engine/throttle/camera/quality changes were made.

## Measured phase

Core and base reflections ready; single-point-v3 still current, point-pair-v3-v4
compiling. This is NOT the final detailed-relief cohort. All120samples are
available for the listed rolling summaries. Medians/P95 in milliseconds:

| Measurement | Median | P95 |
| --- | ---: | ---: |
| CPU total | 1.200 | 1.400 |
| RAF interval | 25.000 | 25.515 |
| Whole GPU encoder | 24.183 | 26.477 |
| Primary trace | 6.095 | 8.389 |
| Direct lighting | 5.571 | 5.636 |
| Atmosphere | 7.602 | 7.733 |
| Glass lighting | 2.228 | 3.015 |
| Specular lighting | 1.638 | 2.425 |

World physics CPU median0.300ms, imagery0.050ms, camera-relief0.000ms.
No background skips, upload-busy frames or frame-generation skips are recorded.
Do not sum individual pass medians into whole-frame attribution. These facts
support a GPU-side limitation in this observed cohort, not terrain causality,
a quality/FPS acceptance or a controlled before/after comparison.

Initial preview exceeded100FPS while core was unavailable. Prior unprofiled
fully loaded observation reached15-20FPS; it has no retained GPU attribution.
Neither is a controlled comparison to this capture. Automatic exposure, clock,
simulation and background shader compilation continued throughout observations.

## Live state and next step

Last observed window remains open on the local Rocket with settings closed,
GPU profiling enabled, point-pair compilation active and advancing RAF counts.
Do not start an offscreen hardware trial alongside it. On continuation inspect
this same window, wait for current/requested point-pair ready and a fresh120frame
window, then download a second profile. Do not reload/restart just because it is
slow. Actual final pair source pass attribution and current-production3FPS
remain OPEN; no source shortcut, default promotion or deployment follows here.

Bounded Cursor source audit solar-shortcut-review-20261113-322935b1 timed out
190.032s with no report or edits. No findings or recovery are claimed; no paid
retry. air_shaders circuit breaker remains; air_docs successes do not lift it.
