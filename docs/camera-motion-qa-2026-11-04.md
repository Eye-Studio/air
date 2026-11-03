# Continuous Camera Input QA And First-Turn Bug

## Implementation

`env/browser/camera-motion-qa.mjs` provides an explicit local input scenario.
`env/browser/modules.mjs` registers it; `app.js` installs it only for ordinary
Earth/non-rocket and samples it at the existing free-camera input boundary.
It does NOT call geographic placement, write camera poses, alter controller
coefficients, clear velocity, reset history, synthesize DOM keyboard events,
start timers/RAF, or access GPU resources. Ordinary absent-QA input passes
through unchanged. Mode changes/manual input/Stop cancel; scene abort disposes.

Gate: unique cameraMotionQA1, framePerf1, sceneearth on exact loopback and NO
qa parameter. Button `Run camera motion (48 input ticks)` runs24D/6Right/18coast
using frozen input records. Only positive dt<=.05 consumes a tick; dt0 pauses.
48 input ticks are NOT48 submitted frames, fixed wall seconds or FPS. Residual
velocity decays through the ordinary controller after the scenario completes.

Helmholtz worker owned only module/eight tests; coordinator integrated the host,
fixed viewport positioning and executed two additional real-controller tests.
Those execute the actual app control block plus world/camera helpers, not a
copied acceleration formula. Ordinary/pass-through states agree exactly; the
actual driver moves/turns and preserves history flags and real key dictionaries.
After the discovered fix, the host test starts from the real geographic view
and checks its orientation at every input step.

## Discovered Actual Bug

The first built scenario revealed an optical handedness discontinuity:
geographic `right=+east` conflicts with EngineCamera's forward cross right=up.
The first effective turn replaces it with the opposite right axis. Raw old
post-motion GPU packet and old geographic source model expose the disagreement;
there was no before-motion GPU capture for that first run.

Localized correction: `env/browser/geographic-view.mjs` uses -east, without
changing world ENU, geographic eye, forward/up, sunlight, shaders or global
controls. New geographic regression FAILS before and PASSES after the fix,
covering25latitude/pitch combinations and tiny independent yaw/pitch/roll.
Independent Fermat six-file source review found no specific blocker, not GPU
acceptance. Source fix7a01c6d3 was kept separately cherry-pickable.

## Executed Runtime

Same Chrome4/tab1570324723/HTTPS4173, ordinary geo22.96/.05/400m,pitch-55,
geoSun1, primary-point opt-in. NO precision QA or GPU burst. Core/reflections/
aerial producer+resolve ready before each manual run. AutoISO/time remain live.

Before fix: build105.4s app83aa3c9edf/characterf0a069ef37/stylesbe87a848e6,
dirty1d283 attribution, immutable slot/tests/camera-motion-20261104/.
Scenario completed48ticks/2.15simulation seconds; source index1/preparations71
then73, no failures, all440492pixels still qualified. There was NO GBuffer
comparison during the sequence; the after-stop comparison is retained.

After fix: build104.5s app096ed6294c/character650be08ebd/same styles,
dirty7a01 attribution, slot/tests/camera-motion-fixed-20261104/.
Before-motion AND after-motion actual GPU packets have orientation determinant
.999999995484 and1.000000015939; forward turns13.110383755degrees without a
handedness flip. Scenario completes48ticks/2.1501simulation seconds. Existing
history blend remains.5. Source index stays1. After-stop primary comparison:
440492positive seeds,0hit/category mismatches, material/UV planes exact,
depth difference up to.108062744m versus old canonical root. That difference is
NOT independently modeled at this moved pose and is NOT declared a depth-error
bound or an HDR pass. Captured console errors[], both QA panels retire at Menu.

Data: docs/evidence/camera-motion-2026-11-04, including old/fixed source stage
receipts, UI states, raw GPU packets, basis-summary.json and screenshots.
Old initial determinant-1 is explicitly SOURCE MODEL, not a GPU-before witness.
Low-detail desert images are not proof of photographic/temporal artistic quality.

## Verification And Delivery Boundary

Final candidate full3030tests/2996PASS/34optional skips/0fail45.984s. Focused
geographic/idle/motion18PASS. Assembly PASS only; native offline check before
the browser-only handedness delta7.47s/52warnings, not native runtime parity.
Workers completed/closed, Cursor breaker retained/no paid retry.

Clean source-only promotion from origin/main34534: cherry-pick1c3e90b80 plus
knowledge3abd25272; ONLY geographic-view, its regression and knowledge changed.
No accelerator or motion driver merged. Clean suite2918/2865PASS/53optional
skips/0fail43.031s, native offline21.52s PASS/52warnings, assemblyPASS. Initial
two local dependency/data failures were repaired via existing identical Jolt/
NASA directory links, not test edits or recooking. No clean local web build.
Normal Deploy41725523316 completedSUCCESS for3abd25272: build-push/deploy both
successful onfsaint-vps-2, world-data-check explicitlySKIPPED for this non-data
change. Independent trusted HTTPS verifierPASS for exact clean revision
3abd252725b519ca06046cb12935806ed9a688b7, built2026-11-03T21:54:24.729Z,
all five bundles/four UI assets. Public app769946893e/charactere6e204e115;
same browser tab reloaded actual new script URLs, menu/errors0. Raw deploy and
public verification receipts are retained beside the runtime evidence. No extra
workflow/Telegram tests were sent. This is clean delivery/menu acceptance, not
a new public scene-FPS or full image-quality claim.

Full goal remains ACTIVE. This closes the bounded input-driver execution and
camera-basis bug, NOT final HDR/motion-blur quality, continuous foreground FPS,
native/VR/LOD/framegen/water or default primary-accelerator acceptance. Do not
retime closed static views or repeat this unchanged input scenario. Next output
oracle needs controlled temporal/exposure data and exact moving-frame ownership.
