# Scene Menu Location Ownership

## Reproduced Failure
Actual public13b75371: ordinary Earth55.75/37.62 reached demanded full readiness,
showed the actor outside the house, GLO30/Jolt and three WorldCover layers with
no current-bundle error. Return to menu succeeded. Selecting Lab then retained
spawnLat/spawnLon and failed before renderer startup:
`Scene location spawn requires earth without rocketMission`.
Raw `evidence/scene-menu-location-2026-10-29/public-lab-before.{txt,jpg}`.
This is a browser route ownership defect, not a shader compilation failure.

## Bounded Fix
`env/browser/scene-menu.js:pickScene` still waits for teardown before navigation.
Explicit menu selection removes the fixed qa override. When choosing anything
except Earth, it also removes ALL occurrences of spawnLat/spawnLon and
geoLat/geoLon/geoHeight/geoSun. Earth re-entry preserves authored coordinates;
unrelated diagnostics and URL hash remain. The strict location parser and
shared world/physics/render contracts are unchanged. Legacy non-GROUND reload
semantics remain unchanged; no native URL layer exists to modify.

## Checks And Remaining Gates
Focused19testsPASS: actual menu callbacks and actual location parser cover Lab,
Orbit, Lake, Glass and Rocket transitions, duplicate parameters, Earth re-entry,
QA exit, unrelated parameters/hash, teardown ordering and no GPU menu admission.
Clean release96812632 (parent13b75371) changes ONLY the menu runtime file plus
tests/knowledge. Full clean2269PASS/19skip/2288total,0fail,46.722s; production
build100.7s PASS/app.fded67c2a0.js/dirty=false. The existing4173 HTTPS server
serves this exact clean revision; no additional server/native app was started.

Actual local browser: fresh menu with the original Earth spawnLat/Lon -> click
Lab -> URL contains only framePerf/gpuPassPerf/scene=lab-room -> normal boot,
all demanded pipelines ready, actor/room image and scoped current-bundle errors[].
Normal return to menu succeeded. Raw `local-lab-boot-after.txt`, `local-lab-ready.*`,
`local-errors.json`, `local-compile-events.json`, `local-menu-return.txt` under
the same evidence directory. Roughly1Hz automated RAF is NOT FPS evidence.

Source96812632 was pushed to main; deploy40821161109 observed IN_PROGRESS.
Public delivery and actual fixed public route remain pending, not implied by
local success or menu visibility. The shader/source acceptance of parent13b is
separate; this host-only change does not alter rendering/physics formulas.
