# Free Camera Idle Release

## Scope

Clean release from2fa452b67. Only the shared browser camera helper changes:
`engine/camera.js::rotateFreeCamera` now leaves the basis untouched when every
angle is at/below the existing1e-8 effective-rotation threshold. Previously even
zero input ran orthonormalization, introducing tiny direction changes and
invalidating exact view caches. Actual turns still normalize; explicit
`orthonormalizeFreeCamera` remains the repair API. No cache-key rounding,
projection formula, shader source, terrain LOD or native camera policy changes.

The broader point-depth candidate remains separate on
`codex/point-primary-clean-20261103` (sourceef4a4704, evidencea491b3f2).
Do not import its private renderer/diagnostic code or claim it is enabled by this
release. Native CPU camera parity and general Earth performance remain open.

## Evidence

`tests/free-camera-idle.test.mjs` executes the actual world/camera modules:
1000idle/subthreshold cycles preserve values and references exactly; all three
effective turn axes remain orthonormal; explicit repair remains available.
Before the fix, the first identity assertion fails because normalization
replaces basis objects even with no turn.

The same two-line helper change was exercised in the built private browser
candidate app00f5e783ae/charactercac365bc51. Submitted frames82 and122 retain
preparationCount2/index1 after a51.21m camera move; all440492 pixels hit body,
miss0/unknown0/errors[]. Prior zero-turn basis drift caused30preparations.
Raw candidate evidence is tracked under that branch's
`docs/evidence/point-primary-clean-2026-11-03/idle-fixed-*`.
This proves the idle invalidation fix, not public FPS or continuous-motion cost.

Clean release checks:2899tests/2871pass/28skip/0fail75.197s; assemblyPASS;
offline native checkPASS19.35s/52warnings. Build/public delivery must be
verified from this release's own CI run, not inferred from a branch push.
