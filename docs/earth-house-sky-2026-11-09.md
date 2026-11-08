# Authored Earth House Scattered Sky

## Actual Geometry

`tools/earth-house-sky-fixture.mjs` loads the same real DEM and factory as
`native/tools/export-earth-scene.mjs`. Tests compare all serialized geometry,
terrain bytes and render origin exactly. The13 actual house boxes and31 prop
spheres are retained; the player collision proxy is excluded by the exporter.
It must not substitute for the astronaut visual mesh.

The producer lacks public layout metadata. A hash-guarded isolated VM observer
captures its lexical layout without changing runtime authoring or inferring
portals from box names. Any reviewed function change fails closed. Receivers
are5mm above actual sampled terrain along authored frame up: just inside the
doorway, deeper inside, and outside. This observer is a QA adapter, not a
recommended runtime scene API.

## Executed Result

`tools/earth-house-sky-gpu.mjs` ran3072 rays,1024 deterministic cosine directions
per receiver, using canonical production `intersectBox`, `intersectSphere`,
`getDiffuseSkyColorAt` and complete atmosphere/body-height integration.
No geometry or atmosphere function was stubbed. Only unused MRT globals are
removed after dependency pruning, declaration and reference checks.

Owned D3D12 child9924 exited0 in1.77s under6GiB/120s/4GiB-free/256MiB-output
limits. Module/pipeline preparation949.534ms is NOT frame time. No shader or
validation errors. All3072 binary visibility values exactly match independent
F64 CPU box/sphere tracing for these inputs.

| Receiver | Cosine-visible fraction | Unit-albedo diffuse sky RGB |
| --- | --- | --- |
| Near doorway | .2529296875 | .0526953 / .0640413 / .0832705 |
| Deep interior | .0263671875 | .0028280 / .0043485 / .0066496 |
| Outside doorway | .5341796875 | .0858635 / .1082127 / .1476026 |

These are cosine-sampled means of sky radiance times geometric visibility,
not normalized over visible rays. Multiply by pi for incident irradiance;
the table gives Lambertian outgoing radiance with unit albedo, no extra pi.
No direct Sun, fake interior fill or door lamp is added. An unoccluded RGB
control is retained per ray. Exact sources/inputs/outputs and report are in
`docs/evidence/earth-house-sky-20261109/`. Report SHA256:
25955f550940ff450285e51b7d751f5261ceed6f85a4a1a51d09466cc999a831.

## Remaining Work

The atmosphere provides nonzero scattered blue light under the real doorway
without a direct solar hit on the receiver. Most deep-interior directions are
blocked, so four-ray sky estimation is susceptible to sparse aperture hits.
The1024-direction reference is QA ONLY, not a per-pixel runtime workaround.
Existing.32 energy suppression and repeated12-step atmosphere integration
with nested solar queries are separate issues; research corrections remain
unshipped. Next: budgeted sky radiance reuse and lower-variance visibility,
then coupled scene image and full-frame cost acceptance. A radiance cache
must not replace occlusion. This gate alone does NOT fix the user's scene.

Limits: no astronaut mesh, DEM/body geometric occlusion, secondary surface
bounces, per-point terrain slope normals, clouds, native frontend, ordinary
browser, full-scene image/FPS or analytic aperture solution. Actual DEM receiver
positions are used, but terrain tracing is disabled. No production deployment.
