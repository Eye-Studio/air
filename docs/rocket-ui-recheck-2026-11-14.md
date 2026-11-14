# Ordinary Rocket Night Observation

Existing Chrome window132696 and existing GROUND tab reused through Windows UI,
without reload, navigation to another build, quality changes or another tab.
Rocket selected from its existing scene menu under prior user authorization.
Settings opened only to download diagnostics, then verified closed. Scene remains
active: do not overlap offscreen GPU/compiler jobs with this browser workload.

Browser API still unavailable, but native Windows UI access works. Do not equate
the missing browser connector with missing access to all visible diagnostics.
No browser JavaScript or console execution was used. Console errors could not
be inspected in this observation.

`docs/evidence/rocket-ui-recheck-20261114/diagnostics.json` is the actual UI
download at2026-11-13T23:55:11.720Z (November14 local time). `observed-ui.txt`
retains an earlier accessibility observation; it is not synchronized to export.
Normal trusted HTTPS build-info still reports dirtyd70e9c968, built November11,
app.4f4ba69ded.js and character.4dc695346c.js. This is NOT current branch/main.

The existing summarizer validates final-cohort readiness and120samples:

| Metric | Median ms |
| --- | ---: |
| Whole GPU encoder | 57.999360 |
| CPU total | 1.450000 |
| Primary trace | 13.959168 |
| Direct transport | 12.091392 |
| Atmosphere | 23.068672 |
| Glass transport | 4.390912 |

Render788x559, display1577x1119, pixelScale2, mono ray/free camera, camera
height406.389m, FOV70. Detailed point-pair source ready/schema4; photos reached
idle with4prepared layers. CPU imagery/terrain work is small in observed UI.
Do not sum independently aggregated pass medians into a frame decomposition.

CPU-packed Sun/up cosine is-0.3938929517, below the local horizon; this is
staging evidence, not a GPU visibility witness. Expensive atmosphere therefore
also occurs in this nighttime observation. A screenshot showed a black scene
with visible UI. That is not visual acceptance or proof of the black image's
cause. Rolling HUD FPS and screenshot timing are not synchronized GPU evidence.

Replay: `node --test tests/rocket-ui-recheck-evidence.test.mjs` and
`node tools/summarize-ordinary-rocket-profile.mjs docs/evidence/rocket-ui-recheck-20261114/diagnostics.json`.
No controlled A/B, new-source browser execution, native parity, performance fix,
production deployment or complete goal acceptance follows from this capture.

Independent current-source review confirms that `ray-atmosphere.js` calls the
canonical body intersection per Sun sample; `sunless-atmosphere.mjs` already
eliminates queries for zero irradiance. Negative camera zenith alone certifies
neither all scattering samples nor relief occlusion. No zenith mask or rejected
spherical-envelope shortcut is justified by this observation. Seven profile and
capture-replay tests pass. Next compare current-source behavior/settings before
claiming the old-build cost survives unchanged.

## Current Source Startup Follow-Up

User approved navigation of the same tab to source HTTPS4196. No rootdist or4173
replacement; source is served live, not an immutable release build. Early preview
~100FPS is not final rendering. Subsequent `current-source-queued.json` records
GPU24.90ms but single-point schema3, point-pair queued for active-image and base
reflections compiling. The summarizer correctly classifies it pending.

`current-source-compiling.json` at2026-11-14T00:09:23.253Z shows base reflections
ready and detailed bank progressing sequentially. Trace spent253033ms queued
and6010ms preparing; directLighting then took119361.8ms, glassPrepare47763.3ms.
glassLighting is preparing, not failed or complete. These are browser host
pipeline preparation observations, not pure driver compilation attribution.
Do not label the whole queue frozen or compare pending FPS to the old ready
bank. Original detailed terrain/reflection and startup performance gates remain
open. No new offscreen compiler/GPU work was launched alongside this scene.

## Current Source Detailed Bank Ready

`current-source-ready.json` at2026-11-14T00:18:27.516Z is the final UI export:
point-pair current/requested ready, schema4, core/base/atmosphere ready. All120
samples available. GPUmedian60.555264ms/P9563.311053ms; CPUmedian0.900000ms;
atmosphere26.279936ms, trace14.516224ms, Direct10.747904ms. This is not a
controlled comparison with the earlier dirty4173 capture: Sun, exposure, clock
and source changed. It confirms the current source's ordinary detailed workload
is still expensive. No FPS improvement or visual acceptance is claimed.

Retained preparation rows all reachedready. glassLighting took170820.2ms,
glassSolarLighting81370.1ms, specularLighting165951.9ms and
specularSolarLighting75025.8ms. The last recorded pipeline finished at
1103909.2ms of page performance time; this is not pure GPU execution or an
end-to-end stopwatch from the scene click. Full original startup/FPS gates OPEN.
