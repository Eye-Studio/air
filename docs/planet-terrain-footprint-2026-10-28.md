# Actual Terrain View Footprint And Photo LOD

## Diagnosis

The planetary shader already intersects the published GLO-30/ETOPO radial field,
but browser residency used intersections with the reference sphere. At the real
Alps test point the ground is2434.1558m above the datum: a camera300m above it
previously used2734m for photographic demand. The shader separately selected
photo mips from camera datum height, so fixing acquisition alone could still
blur a correctly delivered fine photograph. CPU pixel demand also used twice
the engine's actual half-NDC angular pixel width.

## Implementation And Invariants

- `engine/terrain/relief-view-query.mjs`: bounded f64 near-view IO ray query
  against the SAME immutable sampler and certified min/max/slope as the
  published GPU field. Start at its outer shell, use conservative field steps
  and angular-momentum tangential-speed bounds; never take a far-side exit.
  At most192samples/ray,16 exact cached rays, no movement quantization. A
  failed/unresolved near query suppresses fine footprint admission; distant
  views retain analytic addressing. This is not a new collision solver.
- `engine/terrain/relief-camera-residency.mjs`: stable `viewSurface()` snapshot
  changes only with accepted GPU publication or an already committed actor
  primary. A loaded or rejected candidate cannot change IO geometry.
- `engine/world.js`: optional body-local normalized surface ray port for center
  and all footprint rays; no change to callers without a port. Negative-datum
  valleys query terrain before the old reference-body inside fallback. The
  existing spherical/WGS84 analytic policy remains for unsupported/distant
  queries; the radial field adapter is only enabled for spherical bodies.
- `env/browser/app.js` / `global-relief.mjs`: reuse query by published snapshot,
  share actual slant range/pixel demand between relief and photographs; no
  per-frame packet copies, source IO or field reconstruction.
- `shaders/webgpu/ray-scene.js`: material accepts explicit metre footprint. Its
  caller uses actual ray-segment distance and half-NDC pixel angle, not camera
  datum altitude. Same WGSL source feeds web and generated native passes. No
  new binding/pass/feature toggle or change to physics support.
- `streamed-detail-imagery.mjs` / `planet-imagery.mjs`: publish verified global
  detail before any cold regional preparation request, through the existing
  serialized atlas owner. Actual installed source is reported for partial and
  final publications; cancellation/key changes still reject abandoned views.
  Each decoded fine tile also publishes before a slow neighbor. Retain verified
  fine entries after partial failure (metadata64/bitmap16 bounds), never relabel
  partial layers as complete, and expose regional failure to the existing
  explicit geographic retry UI. Retry reuses ready data, not failed-cook loops.

## Verification

One Codex worker supplied8 independent API tests (then closed); coordinator
implemented the disjoint query/residency/host/shader changes and integration.
No paid Cursor retry after the known provider timeout breaker.

`tests/planet-view-interest.test.mjs`, `relief-view-query.test.mjs` and
`relief-camera-residency.test.mjs`:34PASS, including independent elevated-shell
and oblique endpoints, negative heights, misses/inside exits, first-root scan,
1e12 translation, exact-ray cache/submeter motion, bounds/budgets, and accepted
versus rejected publication snapshots. Streaming/host controls40PASS include
ready parent publication before the first regional request.

Final full Node/Naga suite, including per-tile retention and retry-UI controls:
2201total/2200PASS/1skip/0fail56.415s. Focused streaming/host42PASS.
`cargo check --offline --manifest-path native/Cargo.toml --bin gl-native` PASS
8.79s with existing warnings, including generated WGSL validation. Shader
assembly PASS is only assembly; neither check proves native GPU execution.

Actual trusted HTTPS data probe:
`node --use-system-ca tools/probe-relief-view.mjs https://localhost:4173/ 46.5 9.5 300`.
The existing verified GLO30 field returns299.970m slant range,219samples for
the nine unique center/corner rays,0unresolved. Reference footprint latitude
span0.014198deg becomes actual0.001576deg. Actual0.27145m/pixel demand chooses
Swiss z16/four tiles, not a fabricated prepared fixture. Cold query1.21ms,
100-repeat warm average0.111ms on this Node run; unchanged samples after1102
memo hits. These are CPU hint costs, NOT whole-frame FPS. Exact JSON is in
`docs/evidence/planet-terrain-footprint-2026-10-28/actual-glo30-view.json`.

Also executed the ACTUAL dual-point composition used by this scene: Moscow
actor55.74/37.62 plus Alps camera. The v4 published field returns the same range
and z16 demand,496samples/0unresolved, cold1.882ms/warm0.086ms in that run.
`actual-dual-point-view.json` retains the report. This is stronger than testing
a camera-only v3 field but still not a full ordinary frame or native test.

Existing Chrome tab1570324445/trusted HTTPS GPU material fixture rerun after
final source changes:64samples/192channels PASS/maxerror0.018094, coarse/disabled
controls166/167changed. All192components remain BIT-IDENTICAL when unrelated
datum-camera height is poisoned to1e12 with actual ray distance held constant.
Static production post0differences/256halfcomponents, errors[]. Full AX:
`docs/evidence/planet-terrain-footprint-2026-10-28/material-gpu-ax.txt`.

Local build: full `npm run build`127.2s, followed by final normal build tool
rebundle144.4s after adding progressive parents. Final app c252d4f88f/module
e24d16f4ca; dirty parent38a41c24 includes the previously parked builder edits,
so this is NOT a clean release artifact. No new server/native window/tab.

## Ordinary Cold-View Finding

That build reached actual Earth frames at Alps46.5/9.5/2734.2m, with Moscow
actor/Jolt active, camera GLO30 point active and atmosphere ready. Source status
selected LOD16/atlas0.60m N-S and displayed WorldCover parents immediately
(`partial4/8; preparing finer photos`), not a separate rectangle. Console errors
empty. Cold source preparation really produced z16/68994/15837:
634543B/SHA2cea87ca70369a9420d5b2f7ec75f8cf2973adfc60a0fbbe424769f73b7471e8,
all262144pixels covered. Its generated receipt is retained beside the evidence.
Non-mutating HEAD controls later found three of four requested tiles ready.

IMPORTANT failure: the served build still waited for ALL four before decoding
any fine image; the210s view deadline then retained only global parents. This
is NOT ordinary fine-image acceptance. It motivated the per-tile progressive
publication/retained-fine and explicit-retry-UI source fixes above, with focused
slow-neighbor/no-retry controls. Those final fixes POSTDATE the served build;
do not claim that current ordinary tab executed them. Rebuild only after its
reflection compiler finishes, then verify the actual new image. That existing
compiler subsequently reached base-reflections ready (736scene frames, no
restart). Missing fourth source tile16/68995/15838 was then explicitly admitted
once for the requested footprint; metadata202/preparing confirmed. This is a
deliberate warm-recovery data check, not accepted cold full-view performance.
Automated RAF~1Hz/partial GPU~73ms is NOT a controlled FPS result.

## Final Ordinary Warm-View And Release Checkpoint

Source7013dbeb was committed and pushed. After the preceding compiler really
finished, exited to menu and rebuilt once with the normal build tool128.5s.
Local app d8ed3cca56/module fede14f7af, dirty7013dbeb (parked builder edits still
preserved, not included in Git promotion). Reused the SAME browser tab/server.
All four requested z16 assets independently returned non-mutating HEAD200;
`full-view-asset-heads.json`. This is warm recovery after deliberate preparation,
NOT cold full-view latency acceptance.

Actual final ordinary Earth at the same300m terrain clearance reached GLO30
camera-point active, Moscow Jolt mesh active and atmosphere ready. Source status
now shows `ESA WorldCover + SWISSIMAGE`, LOD16/atlas0.60m N-S/eight prepared
layers. Screenshot visibly shows fine rock/slope photographic details covering
the view on the existing planetary surface, without an additional floating
rectangle; console errors[]. `ordinary-final-fine.png` and
`ordinary-final-fine-ax.txt` retain actual evidence. Reflections still compiling
at capture, automated RAF~1Hz/early GPU~72ms: no full-ready FPS or finished
whole-world quality claim. Isotropic mips/source resolution still limit detail.

Remote main was freshly fetched and ancestor-checked, then fast-forward pushed
ONCE7ed5a94c->7013dbeb as an incremental web/data improvement. Normal Deploy
run40607616748/job122550936488 is IN_PROGRESS on fsaint-vps-2, `Build & push
frontend`; ordinary build also includes the world-data service. The separate
manual fake-data-check job is skipped as expected on normal push. No manual
Telegram messages/retries/restarts. Public acceptance requires this SAME run's
completion, exact public HTTPS revision/assets and data-service gates; it is
not established just by the Git push or local image.

That exact run TERMINATED before deployment: imagery-detail Docker stage
failed ERR_MODULE_NOT_FOUND for engine/world/planet-imagery-grid.mjs. The shared
worldcover-source import had been updated but this isolated stage's explicit
COPY list had not. Public deployment was skipped; existing public image stays
unchanged. Fixed Docker COPY without widening the costly stage to all engine
code. New geographic-docker-inputs test verifies local import closure for ALL
four stable data stages, plus an omission control reproducing this exact fault;
13focused packaging/provenance tests PASS. Real subsequent Docker/public gates
must execute the fixed revision; rerunning immutable7013 would fail again.

Fix d26731c4 was pushed to workbranch and main. Successor normal Deploy
40608280707 on exact d26731c4f6ffe117ba31d804d84b4f64034a751f is confirmed
IN_PROGRESS, live job122553176519 at Build & push frontend. Poll this same run;
do not rerun the failed old revision or send manual Telegram cards. Public
revision/data/image acceptance remains pending that actual deployment.

## Remaining Limits

This does not create global submeter source coverage. Coarse-to-fine residency
still must load before its accurate field can improve view interest. Unresolved
grazing or over-budget rays deliberately retain coarser planetary data rather
than claiming a too-small footprint. The sampler's isotropic mip footprint is
not full grazing-angle anisotropy or propagated secondary-ray cones. The same
atlas budgets/radiometric seams remain, as do native data consumers, ordinary
fine-source cold/full-quality/public acceptance, performance and the full original goal.
