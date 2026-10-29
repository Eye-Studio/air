# Demo Freeze Gates, 2026-10-29

## Current Demo Priority
User reconfirmed the three-day demo deadline: finish critical existing behavior,
not a new feature or broad renderer rewrite. The full platform-parity goal stays
open; the demo is a prioritized milestone, not a reduced replacement goal.

1. Address the remaining Earth/NVIDIA startup and frame-cost bottleneck against
   the accepted release. No old candidate is still running; do not restart a
   rejected experiment or mistake historical handoff notes for live work.
2. Fix the demonstrated startup/performance bottleneck; reject candidates that
   merely move cost between passes or improve ground while regressing space.
3. Smoke-test included ordinary scene routes and menu escape on the release
   artifact. Keep web and native acceptance distinct; do not promise parity.
4. Publish accepted changes and verify exact public artifact plus actual startup.
   Keep the previous accepted revision available; no mixed-WIP promotion.

Latest verified published artifact is02c4910ccd1cf28bfa6e44a7a0fd0d93bf7a7ead
(Deploy40937480879 SUCCESS). Exact-zero solar color guard retains canonical
shadow/lighting math; actual GPU360cases/1890HDR components exact, clean2377
tests/native-Naga/build plus local Earth/Lab and public Lab/image/errors/menu
pass. Not a measured FPS, first-cold, full Earth quality or native parity fix.
Details: docs/solar-zero-visibility-2026-10-29.md. Loopback primary coverage
diagnostics are now included but remain absent from ordinary public UI.

Prior verified published artifact930691941a19dfb0ab6e8a08132ea107249f206d
(CI40919830605 success): document device lease and immutable Pro pipeline cache.
Clean2348tests/build, local V3 Lab ON/reentry14hits and earlier V2 real Orbit
Glass reuse; public exact HTTPS/Lab/menu/reentry14hits/device1/image/errors[]
pass. First cold compile, Earth FPS, native and page-reload cache remain OPEN.
See docs/device-session-pipeline-reuse-2026-10-29.md for exact version limits.
Parent604b3b6629dc8523f56ce0d7dcab50a73f32c93e
(CI40911626977 success): repeatable ordinary scene scopes and serialized menu
entry, boot retirement and owner-safe metrics disposal. Clean2328tests/build,
local Lab/early-Orbit/menu/reentry/reflection-ON/errors[] and public exact HTTPS/
ordinary Lab/menu/Lab/menu/image/ready/errors[] pass. No device/cache reuse or
FPS/cold-compile claim. See docs/scene-factory-reentry-2026-10-29.md.
Parentbb42086988016cc3d4c20fe53d2b9f110210599c
(CI40903764880 success): animation preview callbacks now belong to the active
scene, without a duplicate listener. Clean2315tests/build, local ordinary
Lab/menu/reentry and public exact HTTPS/Lab preview/menu/reentry/errors[] pass.
No FPS/cold-compile/cache-integration claim. See
docs/character-animation-ui-lifetime-2026-10-29.md.
Parent69fa106988746fbd42296d4a350ea8f0724e6b32
(CI40898293220 success): follow camera now considers nonplayer solid spheres,
with native player-free mapping and near-entry/containing-anchor guards. Clean
2312Node tests/build and7native camera tests (128actual-source cases) pass.
Local Earth/Lab full-ready/image/errors/menu and public exact HTTPS/Lab full-
ready/image/errors/free/follow/menu pass; NOT final Earth composition/FPS/native
gameplay acceptance. See docs/follow-camera-prop-sweep-2026-10-29.md.
Parentc15c57c09020d30c24f6cd9b6e91d785897cc395
(CI40887757415 success): Glass menu exit now drains its lifetime instead of
reloading the document. Clean2305tests/build, actual local Glass/menu->Lab,
early-loading exit/re-entry/landing, exact public HTTPS/bundles and ordinary
public Glass/menu->landing/earlyexit/errors[] accepted. Water quality/FPS and
Earth startup remain open. See docs/glass-menu-retirement-2026-10-29.md.
Parent030eb7962c1dcd4cde1324c9a4cc7044b6265f85
(CI40881186418 success): explicit dry reflection-OFF demand now skips unneeded
Specular work without omitting required Glass/Atmosphere or changing defaults.
Clean2300tests/build/native check and local Lab OFF->ON->OFF/Orbit/menu pass.
Public exact HTTPS/bundles and ordinary Lab ON/full-ready/image/errors pass;
public menu return was interrupted by loss of browser control, NOT accepted.
See docs/specular-off-demand-2026-10-29.md. No enabled-reflection FPS or cold
compiler speedup claim. Parent9c746472cc5bfdcbeaeff9cf97d16e772a666678
(CI40868078212 success). Scene listeners/queued-frame retirement, clean2295
tests/build/native check, localcontrols/earlyexit and publicLab image/errors/menu
pass: docs/scene-callback-retirement-2026-10-29.md. No shader/FPS/cold-start
change. Parent194d2eab (CI40864234453 success) physics close/late-world publication retirement,
clean tests/build/native check and ordinary publicLab image/errors/menu pass:
docs/physics-scene-disposal-2026-10-29.md. No shader/FPS/cache-host change.
Parent5e765b6e exact public HTTPS metadata/bundle hashes are accepted;
ordinary public full-ready startup/menu is a separate gate. Clean candidate
Lab/Orbit/Earth images, readiness, empty errors and menu return passed locally.
Public ordinary Earth/Moscow also reached full demanded readiness, actual image,
empty error logs and normal menu return. This is smoke acceptance, NOT final
quality or foreground FPS; public solar glass/specular stages still take~108/101s.
Shared raw body-query reuse lowered one full-relief GlassPrepare compiler pair
152.701s->94.551s without changed intersection math/quality; cache uncontrolled,
NOT whole startup/FPS proof. See docs/scene-body-query-result-2026-10-29.md. Also see
docs/scene-menu-location-isolation-2026-10-29.md and
docs/sky-body-root-release-2026-10-29.md. Exact sky body-root reuse is shipped;
its24.48% local bounded GPU saving is NOT a public FPS or compile-time claim.
Earth FPS and minute-long NVIDIA compilation remain OPEN. Relief-certificate
and SkyView candidates finished without demo promotion; do not repeat their
closed comparisons. The smooth optical-depth prototype is isolated and NOT
part of the release, regardless of its standalone numerical test results.

Current coordinator smoke check:55/55 tests PASS for menu GPU admission,
teardown, scene URLs, scene-specific world/transmission admission, native shared
shader profile exports and existing glass motion profiles. This is source/host
contract evidence, NOT a new GPU image, performance or native runtime result.

Demo execution order: startup/compilation and Earth frame cost first, then
ordinary scene/menu regression checks, then accepted release publication and
exact public verification. Keep each change bounded and reversible. A new LUT
or broader renderer refactor must not displace these acceptance gates. No
additional terminal windows, renderer instances or servers are needed.

Until those gates close, defer new gameplay, VR expansion, new water/cloud
methods and unrelated architecture work. Preserve existing requested features,
shared source contracts and documented quality; do not hide a failure by
silently disabling demanded effects or lowering resolution.

## Findings First
- P0: startup/NVIDIA acceptance is not established for the demo release. `docs/native-orbit-startup-2026-10-28.md` records ~273s base/~788s reflections on DX12 RTX3060Ti; dirty, featureless native build, NOT a release benchmark. Repro: ordinary Orbit selection, retain stage logs through full readiness.
- P0: menu repaint is not compiler cancellation or successful escape. `env/browser/scene-menu.js` tracks teardown; `env/browser/app.js` closes admission/disposes pending RHI. Repro: return while compiling, then select another scene and confirm actual navigation/readiness, not merely visible cards.
- Release baseline: `69fa1069` is the latest verified public artifact. Its scoped camera regression and exact delivery passed; this does not close the Earth/NVIDIA performance gates. Older revisions in this document and historical handoff sections are not the current release identity; verify provenance again before publishing.

## Freeze Scope And Source Gates
- [ ] Freeze the five existing scenes plus present experimental Rocket: `lab-room`, `orbit`, `earth`, `lake`, `glass-liquid`, `rocket` (`index.html:17-37`, `env/browser/scene-menu.js:19`). Record owner and PASS/FAIL/BLOCKED per scene.
- [ ] Pin source HEAD + dirty-path inventory separately from deployed `/build-info.json`, bundle hashes and native artifact revision. Do not promote local WIP as public acceptance; preserve other contributors' edits.
- [ ] Freeze demo settings/spawn and existing feature set. No hidden off-scene feature work, new architecture, speculative optimization, blanket quality reduction or new provider. Park unaccepted candidates outside the release.
- [ ] Review actual admission in `env/browser/app.js:6-53,1565-1594`: QA overrides are loopback-only; ordinary geometry drives world/water/transmission/line-light capability. Rocket aliases Earth plus mission; Glass bypasses this app into `env/browser/glass-liquid.mjs`.
- [ ] Keep native profiles distinct: `native/src/gfx/shader_profile.rs`, `tests/native-scene-profile-export.test.mjs` cover Lab/world-dry/world-water exports and capability rejection, NOT Glass runtime parity or GPU compilation.

## Existing Quick Commands (Coordinator Runs Later)
No commands below were executed for this document. Run from repository root, serialize with the coordinator; retain exit code and revision.
```powershell
node --test tests/ground-menu-gpu-admission.test.mjs tests/ground-scene-teardown.test.mjs tests/rocket-scene-menu.test.mjs
node --test tests/world-scene-admission.test.mjs tests/scene-primary-transmission.test.mjs tests/scene-location.test.mjs
node --test tests/native-scene-profile-export.test.mjs tests/glass-fluid-profiles.test.mjs
node --test tests/point-relief-loader.test.mjs tests/point-relief-service.test.mjs tests/planet-detail-host.test.mjs tests/progressive-photo-source.test.mjs
node native/tools/validate-pro-passes.mjs
npm run build
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native
```
- [ ] Source tests/mocked pipelines are host-contract evidence only; native export test assembles into temporary output. Assembly checks names, NOT WGSL compilation. Bundle success is NOT GPU validation; `npm run build` also runs terrain/imagery preparation prebuild scripts.
- [ ] Cargo checks generated WGSL via Naga, NOT NVIDIA lowering/execution; unavailable offline dependencies are an environment gap. If coordinates change, additionally use existing `npm test` and `/tests/planet-precision.html` gates in `docs/world-precision.md`.

## GPU And Visual Acceptance (Every Included Scene)
- [ ] Coordinator exclusively owns UI/GPU access: reuse the existing app/tab, no competing renderer; do not reload a live long compiler. Test ordinary menu selection without QA first, on the actual demo NVIDIA adapter/backend and exact release bytes.
- [ ] Record scene selection -> first real scene image -> all demanded stages ready separately, with timestamps/stage labels, viewport/render scale/settings, adapter/driver/backend. Preserve first-run versus warm-cache distinction; no invented startup budget.
- [ ] Require shader diagnostics, pipeline validation/error scopes, uncaptured errors and device-loss logs plus a full-ready image/motion capture. A compiling/base-only/black/disabled-effect view fails full-feature acceptance. DX12 native requires actual HAL `Using DXC` and loaded compiler paths, not Naga alone.
- [ ] Exercise menu return during startup AND after full-ready, then another scene, for all six IDs; verify teardown drains, new document/scene actually starts, no stale publication, duplicate rendering or error latch. Fresh menu must not allocate WebGPU (`tests/ground-menu-gpu-admission.test.mjs`).
- [ ] Lab: visible room, astronaut/materials, movement and authored line lighting; no unnecessary world topology (`tests/world-scene-admission.test.mjs`). Do not remove the actor to improve timing.
- [ ] Orbit: actual ring/ribs, downward Earth view, glass/reflections and moving astronaut; retain required transmission. Native gameplay acceptance uses existing `native/tools/run-native.ps1` with default Jolt, not a featureless Cargo artifact.
- [ ] Earth: ordinary surface spawn, visible real terrain/photos and matching contact source; record active point generation, installed layers/effective posting, location/FOV and console. Check known warm Moscow plus one bounded cold non-Swiss view with coordinator approval; no token/diagnostic layer needed.
- [ ] Earth data: preserve permanent assets/volumes/ledgers; capture actual same-origin metadata/binary readiness, provenance/SHA and publication, not only HTTP200. `docs/geo-demo-readiness-2026-10-29.md` documents 12 starts/hour and sticky failure limits; no mass cold cooks or silent limit increases. NASA/ETOPO parents are coarse fallback, NOT fine-detail success.
- [ ] Lake: visible surface/underwater transition, authored water/transmission, terrain and real texture assets; capture ordinary motion, not only fixed small GPU fixtures (`docs/native-lake-images-and-texture-demand-2026-10-26.md`).
- [ ] Glass: validate separate `env/browser/glass-liquid.mjs` startup/lifetime and actual vessel/liquid motion/optics plus return to menu. `tests/glass-fluid-profiles.test.mjs` static/tilt/lift/pour tests are NOT GPU/image acceptance.
- [ ] Rocket: keep explicit experimental/staging labels; ordinary Earth terrain/contact plus existing E/refill/control/plume/cutoff checks (`docs/rocket-controls-dem-2026-10-26.md`, `docs/rocket-shared-plume-2026-10-26.md`). Do not promise unfinished stage separation or reset a preserved flight without approval.

## Performance And Release Decision
- [ ] Only after full readiness, use existing `framePerf=1&gpuPassPerf=1` in the same scene/view; retain fresh rolling120 samples, CPU/GPU/present separation, median/tail and sample duration, clocks/contention, console/image. Fix resolution/settings; disable frame generation/automatic scale for comparisons. No best-HUD-FPS or compile-time speedup claims.
- [ ] Apply the same startup/menu/image gates to public release itself; HTTPS bytes and local success do not prove public GPU acceptance. Native/browser results stay separate; no MetalFX/native parity claim.
- [ ] Freeze decision: any startup, NVIDIA compile/device-loss, menu escape or missing-real-terrain failure blocks that scene's demo route; coordinator explicitly chooses a previously accepted artifact/route or declares the gap. Do not silently mark it passed or add off-scene work.
- Source inspection PASS: six menu IDs, capability/profile tests and separate Glass path exist. Build, GPU, visual and measured-performance checks: NOT RUN in this bounded documentation task; historical evidence is scoped above, not revalidated.
