# Rendering Release Readiness

## Runtime Gate

Clean52afc612 build app.8d2cc98346 on trusted local HTTPS4202, same Chrome tab.
Ordinary Orbit was still33%/core passes, directLighting compiling. Menu returned
and ordinary Lab subsequently loaded, image/HUD present, console errors[].

Additional cold variant qa=planet-space&primaryTransmission=full remained33%,
core26.5s with directLighting pending. Menu and immediate Lab selection returned
within the same0.77s tool interaction: menu visibly displayed the explicit GPU
retirement wait instead of unloading an occupied device. The eventual URL
transition completed. One CDP DOM read timed out during transition; next snapshot
showed the new document progressing at71% reflection warmup. The QA query
overrides authored scene selection, so this second target was not an ordinary
Lab acceptance; ordinary Lab was checked independently above.

During the subsequent reflection warmup, Menu -> Exit Air Engine reached the
landing in the same1.25s interaction, no new console/GPU error observed.
This closes the previously unobserved early-exit/re-entry gate for these runs,
not a guarantee of zero driver stalls. WebGPU cannot cancel already-started
compilation; explicit waiting for it is retained. Cold startup is still slow.
No browser restart/security changes/device-destroy bypass were used.

## Source And Package Audit

Codex Russell independent read-only audit of723c1f56..52afc612 found no concrete
deployment-completeness blocker:82 modules/116 script references all present;
new lighting registration precedes manifest; tracked mesh/PNG/FBX/rocket glue/
WASM copied by build/Docker; all glue-referenced WASM exports exist; deployed
WASM URL is explicit. No build/runtime claims from this source audit. Worker
completed and closed; no other live workers or paid retries.

Audit found missing future omission guards, now addressed in
tools/web-runtime-inputs.mjs. Four rocket runtime inputs must be nonempty.
tests/web-runtime-inputs.test.mjs executes success plus empty/missing failures
for each of the four in an isolated temporary fixture. Source FBX is provenance,
not a runtime dependency of the cooked scene. Public mesh/PNG/WASM delivery and
ordinary startup must still be checked after deployment.

Prior validation: docs/direct-compact-scratch-2026-10-25.md (exact numeric GPU,
fixed A/B/A2 and ordinary full-ready world); full1248tests1247PASS1SKIP. New
runtime-input test also PASS. Full goal in platform-parity-goal.md remains active.
Experimental rocket stage/payload art and mission, full water,100FPS,M4/native/XR
are not release-completion claims. Public promotion/CI proof must be recorded
separately; a branch push or this document is not a deployment.
