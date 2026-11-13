# Ordinary Rocket: actual browser GPU profile

## Afternoon Follow-Up

Actual same Chrome132696 reused2026-11-13T14:34:23.737Z; launched Rocket from
the existing local scene menu, no reload/new tab/settings changes. UI diagnostic
download retained as `docs/evidence/rocket-ordinary-profile-20261113/point-pair-ready-followup.json`.
The existing summarizer accepts final-cohort with120samples: GPU74.776576ms,
P9576.3592704ms; CPU1.400ms; atmosphere35.389440ms; trace14.942208ms;
direct13.238272ms; glass5.373952ms. Render788x559/display1577x1119, point-pair
ready/schema4, camera406.389m/FOV70. Photos idle after all4layers prepared.
GPU/CPU counts exclude no phase ambiguity by themselves; simulation and exposure
continued. Screenshot inspected; no claim of controlled A/B or current public
performance. The local server still serves its old build, not current branch.
Settings overlay closed after export. Chrome remains LIVE in Rocket: no parallel
offscreen GPU/compiler until scene load has been retired or isolated explicitly.
Read-only native UI was used where browser API was unavailable. Other tabs and
the unrelated alarm overlay were not changed. No console inspection was available.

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

## Completed detailed-relief observation

Second actual download `point-pair-ready.json` at2026-11-13T03:40:06.505Z,
SHA256ce3f01cf28a882c8c5fa5850db4ecdf0d201ce881e976adb501449cbace4f177.
Core, atmosphere, base reflections and current/requested point-pair source ready;
view schema4, camera-point active. Observed scene counter advanced from56416
at first ready inspection to57007 before export, exceeding the120sample window.
This is supporting UI chronology, not frame-ID-authenticated phase homogeneity.

The retained120sample export measures GPU52.330496ms/P9554.9912576ms and
CPU1.100ms/P951.905ms; RAF50.100ms/P9559.000ms. Individual pass medians:
trace10.649600ms, direct9.568256ms, atmosphere24.313856ms, glass3.735552ms,
specular2.031616ms. Earlier ready HUD window showed44.99ms GPU; retain both
observations rather than selecting the faster one. Clock/exposure/simulation
continued, so this is not controlled A/B proof that the source change caused
the complete difference. It DOES identify atmosphere as the largest measured
pass in this fully ready ordinary local cohort. CPU imagery/physics remain small.

`tools/summarize-ordinary-rocket-profile.mjs <export.json>` validates structural
consistency, actual CPU-encoded dimensions, capabilities, source readiness and
120sample summaries. A ready point-pair bank with schema3 remains pending: bank
preparation is not packet publication. Classification is readiness only, never
FPS acceptance, synchronized readback or proof every rolling sample is homogeneous.
Tests include both retained captures plus missing capabilities, corrupt summaries,
source mismatch, bad encoded dimensions, uncommitted schema and atmosphere/cloud
readiness. No runtime code, quality defaults or local build changed.
Five focused profile tests PASS. Cursor air_docs ordinary-profile-docs-20261113-a75b3ad3
completed53.444s/oneallowedfile/zero violations; coordinator integrated the paragraph
with simpler Russian wording and explicit atmosphere/packet readiness requirements.

## Live state and next step

Last observed window remains open on the local Rocket with settings closed,
GPU profiling enabled, point-pair fully ready and advancing RAF counts.
Do not start an offscreen hardware trial alongside it. On continuation inspect
this same window rather than reopening tabs. Current-production navigation was
requested separately; do not treat local launch consent as blanket tab control.
The old local final-pair pass attribution above is now captured; current-main
production3FPS and a correct performant replacement remain OPEN. No source
shortcut, default promotion or deployment follows from diagnostic measurements.

Bounded Cursor source audit solar-shortcut-review-20261113-322935b1 timed out
190.032s with no report or edits. No findings or recovery are claimed; no paid
retry. air_shaders circuit breaker remains; air_docs successes do not lift it.
