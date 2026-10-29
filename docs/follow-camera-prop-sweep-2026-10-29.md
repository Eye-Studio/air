# Follow Camera Prop Sweep, 2026-10-29

## Contract And Change

Browser `env/browser/app.js:resolveFollowCameraPosition` previously explicitly
disabled nonplayer spheres in its anchor-to-eye obstruction query. It now checks
their rendered radius plus the existing0.18m camera radius, retaining the same
nearest-hit safety margin, box/terrain policy and followed-player exclusion.
No population, physics body, shadow mesh, free-camera control or shader changes.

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

Six Node tests execute the actual browser function and shared sphere/box
intersections: the prior yaw/embedded-eye witness, player exclusion, nearest hit
independent of array order, containing-anchor regression, slot31/32 boundary and
inflated-radius tangency. Six native unit tests PASS, including native first-slot
prop/capacity cases and128 actual-browser-source comparisons with correct
player-free native mapping. These prove the specified calculation, not gameplay.

Independent Codex physics reviewer Descartes found both the native slot contract
mistake and inside-anchor regression in the initial draft; both repaired and
tests updated. Initial passing fixtures had used a fictitious native player and
the wrong64 count; do not cite that first pass as final acceptance.

Ordinary local/public image, camera motion, all-scene/native runtime, clean
release build and performance acceptance are pending. The earlier Earth image
with a large nearby prop does not prove its eye was INSIDE the sphere; this patch
must not be claimed to fix that exact composition without a runtime witness.
No FPS improvement or NVIDIA shader-compilation claim follows from this change.
