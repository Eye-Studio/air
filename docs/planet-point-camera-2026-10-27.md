# Independent Planetary Point Interests

## Implementation And Invariants

`engine/terrain/relief-camera-residency.mjs` now owns an independent GLO-30
interest, including changes INSIDE the same 5-degree ETOPO parent. Geographic
hysteresis retains demand cells. Host slant-distance/FOV/render-height estimates
the source footprint: enter at <=30m/pixel, retain through36m/pixel. Legacy
callers without footprint use a bounded50km slant-distance policy. This is not
a complete curved-screen error/occlusion or multi-tile LOD solution.

`env/browser/global-relief.mjs` owns separate cancelable two-field point IO for
the camera, alongside its ETOPO loader. No camera move changes actor CPU heights,
props, meshes or Jolt. Stale actor generations invalidate pending camera work;
GPU failure retains the old composed field AND its frame owner. No automatic
failure retry storm. Return to actor restores its exact packet.

`engine/terrain/relief-interests.mjs` composes coarse parents first, then actor
point detail and camera point detail. `point-relief.mjs` adds the camera delta
over the actual composed coarse parent, masked to ZERO throughout actor point
support (including blend boundaries). A16point-cell Euclidean smoothstep moat
outside that rectangle enters the camera delta continuously. This avoids
modifying the physical height source under an actor while the camera moves.

## GPU Contract

Binding18 v4 retains the v3 primary descriptor and point samples. Primary
descriptor37 points to an appended40float camera descriptor;38=moat cells;
39=actor-only Lipschitz bound. Camera descriptor uses the existing frame/data/
support layout, reserved37..39zero. It references the same v1/v2 parent version,
camera pointer and parent bound. Combined height range/bound live in the header.

The same shared WGSL owns both point reads, moat, normals and intersections.
Outside both support balls, trace the parent with steps capped at support entry.
Inside actor support but outside camera support, retain the actor-only bound
and cap at camera entry. Else use the conservative composed bound, including
camera delta and moat gradients. Normal stencils select the physical point
scale in either support. No new pass, binding or source-specific shader.

RHI enabled capacity20635844B covers the two bounded1025-square fields and old
parents. Disabled Lab retains64B. Ordinary two513 fields over two ETOPO windows
use14336196B. Validation checks both descriptors BEFORE allocation. Commit and
rollback own buffer + both128B frame templates together. Origin-only updates
write at most256B, not the map. All frames validate before either write.
`env/browser/app.js` obtains frames from the actual resident camera composition,
not only from the actor payload, so final rendering and rebasing agree.

## Executed Evidence

- Actual production WGSL / real RHI owner / real pinned Alps and Moscow samples
  over verified ETOPO parents: cameraAlps225rays maxdistance0.373827m,
  maxnormal-vector error0.006516; cameraMoscow225rays0.086938m/0.000465.
  Actor control with remote camera: another225rays0.086939m/0.000465.
  All675rays hit, valid normals, errors[]. These are numerical GPU fixtures,
  NOT ordinary image/FPS/native acceptance. Raw DOM evidence is under
  `docs/evidence/planet-point-camera-2026-10-27/`.
- CPU actor support equality/actual camera height/owned packets/two large-world
  frames, malformed second descriptor, pre-write frame validation,256B rebase,
  rollback, same-ETOPO camera transitions, footprint hysteresis and legacy
  controls pass focused tests. Final full suite:
  2025total/2010PASS/15skip37.534s.
- Shared WGSL assembly and offline Cargo/Naga pass8.49s/52warnings. Native GPU
  and native producers do not yet consume GLO-30 point fields.
- Production closure test reaches BOTH actual worker entrypoints recursively
  from the sidecar entry, checks copied modules and production packages, point
  proxy precedence and the public release gate before Telegram success.

Cursor147137a0 was bounded to deployment tests but timed out181.152s with no
changes/report. No paid retry or integration was claimed. Coordinator wrote and
executed the narrow closure checks locally after the worker was terminal.

## Open Acceptance

Clean ordinary camera/actor publication and image were executed below;
full-quality image, foreground performance, public sidecar activation and
release remain to verify.
Permanent source/cooked files are preserved. One bounded camera field is not
whole-visible-planet fine residency; source gaps, oceans and fine poles retain
genuine parents. The original multi-platform/water/shader/game goal remains
active, including known dark authored house and native parity limitations.

## Ordinary Runtime And Release

Clean7ed5a94cc1dfa13ba893d8ab43cee184ce619c95 build124.2s,
app.21875e9f61.js / character.5af082dd15.js, built2026-10-27T11:17:31.992Z.
Trusted local HTTPS revision/bundles/HTML/UI bytes PASS.

Ordinary scene: spawn55.74/37.62 (Moscow), camera46.5/9.5 (Alps),10000m,
geoSun1. Original FOV120 correctly retained ETOPO camera37/8: estimated
footprint too coarse for point detail. Changed FOV to55 THROUGH actual settings;
camera acquired/prepared/published terrain/16/3032/696 while actor retained
terrain/16/3481/548, Jolt geographic collider/waits0 and EGM2008=129.4m.
Actual five ESA LOD11 photo layers, atmosphere ready/errors[]. Screenshot and
DOM saved as ordinary-alps.png/txt. Checked view has no floating square;
soft/nodata photo transitions and ordinary quality remain NOT accepted.

Actual camera binary1052676B, SHA
a1135440cb499a25a4aad275c42752f53a9e6ca17ba0058e5d38da3159d0fb1e,
min1549.4945068359375m/max3299.3857421875m. Permanent source/cooked data stay
under assets/world/terrain/copernicus-dem-30m/regions/16/3032/696.

Cold ordinary compilation remains a REAL OPEN defect, not solved by these
geographic changes: directPrepare86.010s, atmosphere40.400s, directLighting
15.083s, directSolarVisibility9.288s, directSolarLighting8.698s. Optional glass
prepare85.250s and solar91.849s were also observed. Raw current-tab logs saved
in ordinary-compilation.json; entries retain their original timestamps/URLs.
Automation cadence near1Hz and mixed readiness are NOT a foreground FPS result.
Do not interpret passing Naga or675rays as acceptable cold loading/frame cost.

7ed5a94c fast-forwarded normally to main, no force or primary checkout edits.
One existing Deploy run40495913822 is live; build122161186138 on fsaint-vps-2
was in_progress at Build & push frontend when checked. world-data-check skipped
as expected for normal production path. No repeat dispatch or Telegram test.
Inspect THIS handle for completion, then trusted public web/data verifier and
ordinary public GPU startup. Publishing source is not completed deployment.

Update: run40495913822 build122161186138 and deploy122163723154 SUCCESS.
Trusted public HTTPS verifier accepts exact7ed5a94c HTML/bundles/UI, built
2026-10-27T11:27:28.366Z, app.5160e47b97.js/character.5af082dd15.js.
Actual public point metadata/licence/default23/0 binary1052676B and pinnedSHA
c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1 PASS.
No extra Telegram network-test cards or repeated deployment were sent.
Ordinary public browser startup is under separate verification, not inferred
from deployment or the trusted file/data verifiers.

Ordinary PUBLIC7ed scene executed: actor23/0 stayed on point2880/1072/Jolt
341.3m/waits0, cameraAlps4500m independently acquired point3032/696 with
fiveESA LOD11layers; atmosphere ready, reflections compiling, no new application
errors after public startup. Saved docs/evidence/planet-point-public-2026-10-27/.
Actual public Alps1052676B SHAa1135440cb499a25a4aad275c42752f53a9e6ca17ba0058e5d38da3159d0fb1e,
1549.4945..3299.3857m matches the local verified source. Public image still has
soft/nodata patches and thin dark streaks: QUALITY NOT accepted. Do not infer
the streak cause without a matched whole-view ray control. Background~1Hz is
not foreground FPS. This supersedes the earlier pending public startup gate,
not the full-quality/native/global-coverage/performance gates.
