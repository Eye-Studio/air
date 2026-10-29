# Demo Freeze Gates, 2026-10-29

## Current Demo Priority
User reconfirmed the three-day demo deadline: finish critical existing behavior,
not a new feature or broad renderer rewrite. The full platform-parity goal stays
open; the demo is a prioritized milestone, not a reduced replacement goal.

1. Close the already-running Earth/NVIDIA candidate against a matched baseline:
   full readiness, total GPU cost, image and errors. No reload of a live compiler.
2. Fix the demonstrated startup/performance bottleneck; reject candidates that
   merely move cost between passes or improve ground while regressing space.
3. Smoke-test included ordinary scene routes and menu escape on the release
   artifact. Keep web and native acceptance distinct; do not promise parity.
4. Publish accepted changes and verify exact public artifact plus actual startup.
   Keep the previous accepted revision available; no mixed-WIP promotion.

Current published runtime is6450a771 (CI40806480779 success), superseding the
dated3328 baseline below. Public Earth outside-house composition, installed
WorldCover imagery, GLO30/Jolt, demanded reflections/atmosphere and menu return
have actual image/error evidence in docs/earth-demo-start-2026-10-29.md. Earth
FPS and minute-long NVIDIA compilation are NOT accepted yet. Relief certificate
73ae9cb8 remains diagnostic/default-OFF pending the same live full-game run;
passing numerical GPU tests does not satisfy that gate. No shader optimization
from this candidate has been deployed.

Until those gates close, defer new gameplay, VR expansion, new water/cloud
methods and unrelated architecture work. Preserve existing requested features,
shared source contracts and documented quality; do not hide a failure by
silently disabling demanded effects or lowering resolution.

## Findings First
- P0: startup/NVIDIA acceptance is not established for the demo release. `docs/native-orbit-startup-2026-10-28.md` records ~273s base/~788s reflections on DX12 RTX3060Ti; dirty, featureless native build, NOT a release benchmark. Repro: ordinary Orbit selection, retain stage logs through full readiness.
- P0: menu repaint is not compiler cancellation or successful escape. `env/browser/scene-menu.js` tracks teardown; `env/browser/app.js` closes admission/disposes pending RHI. Repro: return while compiling, then select another scene and confirm actual navigation/readiness, not merely visible cards.
- Release baseline supplied by coordinator: public `3328bbc7` is geo-only success, NO FPS fix. Older public revisions in `docs/agent-status.md` / geo notes are historical, not the current release identity.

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
