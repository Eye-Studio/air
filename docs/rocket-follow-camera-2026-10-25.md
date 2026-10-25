# Rocket Follow View

`engine/game/rocket-follow-camera.mjs` is a pure host-independent f64 camera
calculation. It consumes the active vehicle ABI1 snapshot, body center, requested
camera basis and distance40..2000m. Eye = bodyCenter + (localVehicle - forward *
distance); target = bodyCenter + localVehicle. Camera/target translation is locked
without velocity-dependent lag. Basis and output are independently owned and
validated; no render f32 conversion occurs before rebasing.

`env/browser/rocket-world.mjs` owns the scene's follow toggle and distance control
(default160m), uses `session.snapshot().frame.vehicle.snapshot` rather than debris,
and retains abort-owned event listeners. `env/browser/app.js` cycles free -> follow
-> astronaut -> free only in Rocket. Panel toggle can enter/leave follow directly.
Existing free-camera rotation orbits the eye around the vehicle. Free translation
does not accumulate hidden velocity while following. Actual followed eye is
published before audio listener, autofocus and mono/stereo view construction;
free mode retains that eye when following is turned off. Mode changes reset
temporal history. No GPU pass or shader is added.

Checks: `node --test tests/rocket-follow-camera.test.mjs
tests/rocket-follow-host.test.mjs` (9pass): Earth/1e12 translation, moving vehicle,
rotated basis, distance/ownership/invalid inputs, actual host toggle cycle,
non-Rocket modes and frame ordering. Real Chrome local HTTPS production build:
follow enabled, distance160->300m, manual10s thrust, height363.82->1082.96m,
speed146.74m/s, vehicle remains centered with live plume. No error logs; only
existing FBX material/extra-weight warnings. Public user's already running flight
was not reloaded; a separate existing menu tab was reused for local acceptance.

Native rocket scene is not yet implemented; pure math is reusable but this is
not native/VR runtime acceptance. Staging and authored separated-stage/payload
assets remain open as documented in `rocket-launch-contract.md`. A future stage
transition must keep providing the active mission vehicle; do not hardcode a
detached component ID into the camera. This feature does not close the full goal.

Cursor bounded math/test worker completed82.506s, two allowed files, exit0; main
coordinator integrated/reviewed and executed host/browser acceptance. No paid retry.

Publication: sourcea010031e pushed main/release branch; clean local production
build served on LAN HTTPS4173 (PID15260), exact manifest revision/dirty=false
checked. Existing QA4202 helper stopped. Deploy40200642755 image121190891558 and
deploy121191121449 completed SUCCESS. Public HTTPS verifier passes exacta010031e,
landing/game references, bundle contents and UI assets. Public Chrome Rocket
loads, follow toggle/actual3s climb centered at426.68m, plume visible, errors[].
QA returned to public menu to release GPU; user's existing flight unchanged.
Do not infer future site delivery from successful build/push alone. Full JS suite
1353tests:1340pass13skip. Native dependency follow-up was separate commit936125f8.
