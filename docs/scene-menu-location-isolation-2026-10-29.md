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

Source96812632 was pushed to main; deploy40821161109 completed SUCCESS.
Actual public HTTPS metadata/HTML/content-hash bundles verified05:11:07Z:
app.1e5810ab35.js, unchanged character.e0bea88ca2.js/styles.be87a848e6.css.
Raw public-delivery.json under the same evidence directory.

The SAME public menu URL with Earth spawnLat/Lon now selects Lab with those
keys removed, renders the actual room/actor with all demanded pipelines ready,
and returns to menu normally; scoped current-bundle errors[]. Raw
public-lab-ready.*, public-errors.json, public-compile-events.json and
public-menu-return.txt. This closes the reproduced route defect, NOT other
scene GPU/native/performance gates. Parent13b shader acceptance is separate;
this host-only change does not alter rendering/physics formulas.
