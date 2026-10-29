# Follow Camera Prop Sweep, 2026-10-29

## Contract And Change

Browser `env/browser/app.js:resolveFollowCameraPosition` previously explicitly
disabled nonplayer spheres in its anchor-to-eye obstruction query. It now checks
their rendered radius plus the existing0.18m camera radius, retaining the same
nearest-hit safety margin, box/terrain policy and followed-player exclusion.
No population, physics body, shadow mesh, free-camera control or shader changes.
Only follow-camera sphere entries use a zero minimum positive distance; the
old5cm box self-hit filter would discard a real nearby sphere entry. Generic
shadow/scene sphere queries and boxes keep their original threshold.

Containing inflated spheres are skipped for this follow query only: selecting
their exit root and subtracting the safety margin would pull an already-clear
eye back inside a prop. Generic scene/shadow queries retain their prior behavior.
This is an outside-anchor sweep, NOT endpoint depenetration or a proof of freedom
from all overlapping boxes/spheres/terrain. Infeasible or initially embedded
desired poses remain a separate constraint problem.

Native `camera/blockers.rs` implements the same query in scene-local f64, called
by `camera.rs:follow_player`. Native export has ALREADY removed the player:
native slot0 is a prop and must be checked. Browser slot0 is the player and is
ignored. Respect each rendered packet's32-slot capacity, not a mocked64 limit.
Runtime algorithms still live in separate hosts; the actual-source oracle
checks agreement, not completion of the full single-source architecture goal.

## Executed Checks And Limits

Seven Node tests execute the actual browser function and shared sphere/box
intersections: the prior yaw/embedded-eye witness, player exclusion, nearest hit
independent of array order, containing-anchor regression, slot31/32 boundary and
inflated-radius tangency and near-entry bias. Seven native unit tests PASS, including native first-slot
prop/capacity cases and128 actual-browser-source comparisons with correct
player-free native mapping. These prove the specified calculation, not gameplay.

Independent Codex physics reviewer Descartes found the native slot contract
mistake, inside-anchor regression and near-entry bias; all repaired and
tests updated. Initial passing fixtures had used a fictitious native player and
the wrong64 count; do not cite that first pass as final acceptance.

Ordinary local/public image, camera motion, all-scene/native runtime, clean
release build and performance acceptance are pending. The earlier Earth image
with a large nearby prop does not prove its eye was INSIDE the sphere; this patch
must not be claimed to fix that exact composition without a runtime witness.
No FPS improvement or NVIDIA shader-compilation claim follows from this change.

Development full suite2419PASS/34skip/2453total52.570s before the final near-entry
test. First clean candidate64ccf745 (parentc15,6paths/1990verified blobs) had
2311PASS/21skip/2332total50.885s and build98.2s, but re-review found the near-entry
gap AFTER that build. Candidate64 is NOT accepted or pushed to main. Its results
do not validate the final source; new clean build/runtime gates remain required.
Final threshold-only source re-review found no remaining concrete finding in
that bounded change; no reviewer runtime/performance claim. Worker closed.
Local HTTPS was restored to accepted c15 after the draft review; unaccepted64
artifact retained at `.air-agents/dist-follow-spheres-64ccf745-unaccepted`.
No active browser scene was running during the artifact swap; production c15
was never changed. Final source is pushed on development as02317610.

## Corrected Clean Candidate And Local Runtime

Selective69fa106988746fbd42296d4a350ea8f0724e6b32, parentc15, contains six
reviewed paths,1990nonasset blobs verified, normal index preserved. Clean full
Node2312PASS/21skip/2333total49.476s; build96.5s/app.63b04fbea3.js/dirty=false.
Clean offline native camera tests7PASS including128actual-source oracle cases;
32.58s test build/28warnings. No native game/GPU or full-parity acceptance.

Ordinary local Earth reached full required Glass/Atmosphere readiness, actual
image and errors[]; normal menu return succeeded. Actor is visible, but large
props still crowd the initial random layout. This is NOT final composition
acceptance or a matched before/after reproduction of the earlier image.
Reported GlassSolarLighting107.359s/Compose33.428s remain unacceptably long;
cache-uncontrolled, no shader/compiler speedup claim. Normal local Lab also
reached full readiness/image/errors[], follow->free->follow and menu return
passed without changing video settings. Evidence:
`evidence/follow-camera-prop-sweep-2026-10-29/local-*.{txt,jpg,json}`.

The scoped obstruction policy passed source/calculation and ordinary startup/
mode/menu regression gates, not all world constraints. Main was fast-forwarded
to69fa1069. Deploy40898293220 is separate; exact public delivery and ordinary
public startup remain pending until checked. Local4173 serves clean69fa; rollback
acceptedc15 is `.air-agents/dist-before-follow-spheres-v2-69fa1069`. Earlier64
remains parked/unaccepted; do not deploy it. Full original goal remains active.

## Public Delivery

Deploy40898293220 completed SUCCESS for69fa106988746fbd42296d4a350ea8f0724e6b32.
Independent HTTPS verifier accepted exact revision, HTML, bundles and UI assets:
public app.cad7389bf1.js/character.257f32306f.js. Actual ordinary public Lab
reached all demanded Specular/Atmosphere stages; image/errors[], follow->free->
follow and menu return passed. Public tab left in menu; no live compiler was
abandoned. Captures/logs/delivery receipt are in the same evidence directory.

This closes the scoped release/ordinary regression gate, not a public Earth
trajectory test, final Earth composition, native gameplay, FPS or first-compile
performance. No parameter/quality change was used for admission. Full goal stays
active. A separate unbuilt animation-UI lifetime fix in development is NOT part
of this runtime, even though both touch app.js.
