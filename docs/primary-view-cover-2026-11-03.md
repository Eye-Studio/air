# Selected Primary View Geometry / Actual WebGPU Gate

## Source Ownership And Geometry

`createOwnedPrimaryPlanetCover` in `planet-screen-error-cover.mjs` couples the
planner bounds AND actual vertex sampler to ONE genuine geographic-source owner.
`prepareGeographicSectorHeightBounds` now supplies its own EPSG3855 sampler and
a WeakSet identity brand. Copied/proxy/fake owners reject; caller-supplied relief
is ignored. Generic historical flat-cover APIs remain unchanged.

The complete existing stitched cube cover is cooked from the selected plan,
including bodyHigh/bodyLow precision, not a disconnected local terrain patch.
The actual source retains global/fine/point layers. The selected0/0 orbital view
uses489chunks,259780triangles and the original512leaf/.75pixel/cells16 limits.
The source is authenticated CPU-authored packet32168675, not captured13691c.

## Camera Contract

The planner takes PHYSICAL verticalFovDegrees. Air raster rays use normalized
UV +/-0.5 multiplied by tan(camera.fov/2). Therefore fixture camera.fov is
`2*atan(2*tan(physicalVerticalFov/2))`, not the same numeric angle. This run uses
physical60degrees at1280x720, Air angle about98.21degrees. Without this conversion
a narrower view would not prove the planner's pixel bound. Pure tests cover
10/60/120degrees and invalid inputs. This does not change the game's camera.

## Actual Browser Result

Existing Chrome3/userQA tab1570324723, existing HTTPS4173, no new tab/server.
GPU_COMPLETE/disposed, errors0, all921600pixels hit finite geometry. Omitted draw
produces zero hits; omitted encoder retains poisoned nonfinite pixels everywhere.
Tiny seed pipeline creation21.5ms, NOT full production compile/startup or FPS.
No dispatch timing or matched whole-frame performance measurement was made.

Independent f64 nearest triangle checks use packed bodyHigh+bodyLow geometry,
exact primary rays and per-mesh AABB broadphase. ALL576 sample-grid rays hit and
match depth within the frozen `.02m + distance*3e-6` tolerance. Maximum observed
depth difference0.067625309m at roughly200km. Unit/outward normal checks pass,
but they do not certify source shading normals.

Canonical CPU radial residual is checked against the winning chunk's established
position error plus that depth allowance. Maximum residual10.218278m; this is
NOT5mm terrain or universal ray quality. The PRIMARY projected positional bound
remains0.74959787803pixel in the stated view. Coarse invisible chunks retain no
authority for shadows, reflections, physics, arbitrary views or grazing roots.

Raw output, analysis, screenshot, exact served page/RHI/shader, manifest and four
packed mesh streams: `docs/evidence/primary-view-cover-2026-11-03/`.
All meshes share four staged blobs to avoid thousands of HTTP file requests.
Full readback hash is recorded; complete pixel bytes are NOT archived, only
576samples and full-image hit/nonfinite counts. No full shaded game image or
albedo/atmosphere quality acceptance is implied by this geometry-only page.

## Validation

Independent Linnaeus added7owned-cover and14analyzer tests, reviewed the fixture/
harness and is closed. Synthetic controls reject fake sources, mutated snapshots,
malicious alternate relief, partial budget output, missing pixels, corrupted
depth, wrong/duplicate sample coordinates, nonfinite references and bad normals.
Final21focused tests pass;15earlier cover/view tests also pass. GPU raw was
reanalyzed after adding explicit finite CPU-reference checks; no GPU rerun.
Full3604tests:3546PASS,58skip,0fail in42.110s after final source/test changes.

```text
node --test tests/owned-primary-planet-cover.test.mjs tests/primary-view-cover-analysis.test.mjs
node tools/primary-view-cover-fixture.mjs stage ../single-point-cohorts-main <existing-server>/dist/tests/primary-cover-20261103
node tools/primary-view-cover-fixture.mjs analyze ../single-point-cohorts-main docs/evidence/primary-view-cover-2026-11-03/raw.json
npm test
```

CLI analysis regenerates the same immutable source/plan/geometry and verifies
the exact fixture/shader identity before interpreting raw GPU data. Preparation
was about2.2seconds in this process, still not a frame callback. Actual GPU work
is triggered only by the page's Run button. Same tab returned to local GROUND
menu after disposal. No acquisition/application build/native/production deploy.

## Next / Limits

No game view loop, new worker geometry transport or primary-hit RHI integration
is enabled by this change. Need worker-owned selected-cover transfer and a
PRIMARY-ONLY GPU consumer with complete canonical fallback, plus image/HDR and
matched whole-frame cost gates. Do NOT install this cover as the universal ray
scene. Everest512budget and exact-view reuse/hysteresis remain unresolved.
Original full game/world/native/water/VR/performance goal remains incomplete.
