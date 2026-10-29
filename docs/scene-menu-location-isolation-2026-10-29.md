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
Clean full suite/build and real fixed-route browser acceptance remain pending.
Do not infer a successful transition merely from visible menu cards.
