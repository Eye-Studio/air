# Earth Camera Sphere Clearance Review

Bounded read-only Codex physics reviewer Carson inspected ordinary Earth
placement/camera code while the published shader compiler continued. No source
changes, GPU/build or contacts test was performed by the reviewer.

`env/browser/app.js:resolveFollowCameraPosition` disables sphere ray blockers
and endpoint push-out handles boxes only. A controlled generation witness using
draws(radius,x,z)=(0.99,0.99,0.75) yields a sphere at local(2.94,1.192,-2),
radius1.192m. With the corrected spawn, before character readiness, yaw90deg/
pitch-5deg produces an eye near(3.930,0.677,-2), distance1.116m: about0.076m
inside that sphere (flat-local tolerance0.002m). This is NOT the observed public
seed or evidence of actual Jolt contacts. Runtime/character-ready/DEM cases
remain to be tested before implementation.

Generated centres east[-3,3), radius[0.4,1.2), actor east5.5/radius0.36 imply
over0.94m horizontal spawn clearance. Default yaw180deg leaves the requested
eye near east5.5, so this witness does NOT explain the initial public screenshot.
Ordinary browser Earth uses Math.random; native export is seeded. No sphere-pair
rejection exists. Native follow blockers are also box-only.

Possible bounded fix: endpoint-only nonplayer-sphere clearance using the existing
0.18m camera radius plus0.02m margin, then terrain/OBB revalidation. Do not blindly
turn all decorative spheres into pullback ray blockers or change object/physics
population. No fix is implemented or accepted by this review.

Public13b base-only image is obscured by close coloured surfaces while Glass is
still compiling; it is NOT full-ready visual acceptance or a diagnosed cause.
Preserve that compiler and inspect the full-ready image before attributing it
to this gap or to the algebraically equivalent atmosphere change.
