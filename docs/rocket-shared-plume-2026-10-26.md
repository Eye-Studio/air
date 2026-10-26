# Shared Rocket Flame And Smoke

## Implementation And Invariants

- `physics_wasm/src/rocket_plume.rs`: common Rust visual state, f64 body-relative
  positions, finite admission before transactional state commit. Defaults:
  smoke192,30births/s,6s lifetime; absolute maximum384smoke+8*16flame=512.
  Flame follows active thrust even in vacuum; smoke birth additionally requires
  positive atmosphere effect. Cutoff removes flame with a zero-time refresh;
  existing smoke ages only while simulation time advances.
- `physics_wasm/src/rocket_plume_api.rs`: owned WASM state, constructor nozzle3
  rows and nominal thrust; advance snapshot20/basis9/wind3/ground (0=none).
  Particles are owned position3/radius/color3/opacity/kind9 rows. No JS memory
  alias or GPU readback, explicit clear/free lifecycle.
- `engine/effects/rocket-plume-kernel.mjs` and `env/browser/rocket-world.mjs`:
  ordinary web scene uses Rust state through strict type/ownership adapter.
  Old JS state is now a reference/test oracle, NOT the ordinary live host.
  Rebuilt wasm-bindgen0.2.125 glue and126884B WASM are tracked.
- `native/src/rocket.rs`: GameRocket updates effects after each accepted120Hz
  Flight/Jolt step, then publishes owned particles in RocketFrame. Ground smoke
  projection uses the authored pad's radius, not an unrelated mean-body radius.
  Pause/inactive/stall/cutoff refresh active flame without consuming time.
- `native/src/gfx/rocket_plume.rs`, `native_rigid.rs`, `pro_frame.rs`:
  exact shared `createRocketPlumeWGSL({metricDepth:true})` exported by assembler.
 96B camera/48B instanced billboard, back-to-front center sorting, f64 eye
  subtraction BEFORE f32 packing, finite/budget/format/viewport preflight.
  Single load/store HDR render pass after rigid MRT and before existing optics.
  Samples updated metric hit (including Rocket), does NOT sample writable FX.
  Premultiplied RGB blending preserves destination alpha (ZERO/ONE); native
  relies on shared metric occlusion, no additional hardware depth attachment.
- Native Rocket-only resource demand compiles this pass with its rigid asset;
  no allocation/compilation for other scenes. Checklist retains separate timed
  `rocketPlume` row. Native UI now reports flame/smoke particle counts instead
  of saying those effects are absent.

## Executed Gates

- Cursor `shared-rocket-plume-20261026-v1-b689caf9`: completed123.068s, two allowed
  Rust files, no violations/retry, six state tests. Coordinator reviewed and
  integrated; adapter/game/render/export/actual-WASM/GPU acceptance is separate.
- Rust crate47PASS. Native124PASS23ignored; all-targets check and actual buildPASS.
- Actual WASM100frame JS-reference comparison across atmosphere/vacuum/cutoff/
  ground/wind/expiry: positions1e-8m, color/radius/opacity1e-12. The native test
  independently executes the same real JS oracle. Invalid frames, bounded
  counts, ownership,1.5e11m rebase, free/disposed lifecycle covered.
- Actual RTX3060Ti DX12 and Vulkan `native_rocket_plume_gpu` bothPASS: visible
  linear HDR, full metric occlusion, two queued draws, exact alpha0.375 retained,
  invalid viewport rejected, empty validation scopes. Not all-scene FPS proof.
- Node1496PASS15skip/1511total; ABI50 and runtime11 assertionsPASS, assemblyPASS,
  production buildPASS. Export equality runs assembler in an isolated temp dir,
  never assumes a pre-existing generated directory in a clean checkout.
- Ordinary windowed1280x800 DX12 app5768: full Rocket ready, new shader65.6ms;
  follow flight with sustained thrust to6.2km/459.6m/s, visible exhaust/smoke;
  cutoff at~21.4km removed flame, no ERROR/panic/validation log. HUD~120FPS is
  observational, not controlled pass timing or a universal performance promise.
  Images in `docs/evidence/rocket-shared-plume-2026-10-26/`.
- SAME local ChromeQA1570324445, current HTTPS dist: real one-second thrust,
  altitude370.74m/speed13.88m/s, flameON/smoke30; cutoff immediately flameOFF,
  smoke30 retained. Image inspected, console errors[], then MENU. Public tab
 1570324372 untouched. Browser HUD varied strongly during startup/automation;
  no causal FPS improvement or acceptance of the100FPS goal.
- App5768 closed only from observed MENU for final count-label relink. Final
  app30836 OPEN WINDOWED DX12 MENU. Original16032 also closed only from MENU.
  Existing HTTPS15260 preserved; no new tab/server or live worker.

Reproduce native GPU gate with initialized toolchain and
`AIR_GPU_BACKEND=dx12` or `vulkan`:

```text
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt native_rocket_plume_gpu -- --ignored --nocapture
node --test tests/rocket-plume-kernel.test.mjs tests/native-rigid-export.test.mjs
cargo test --offline --manifest-path physics_wasm/Cargo.toml
```

Use the WASM rebuild commands in `rocket-shared-attitude-wasm-2026-10-26.md`.
Ignored logs are `.air-agents/rocket-plume-*.log`.

## Open Limits

These are bounded visual billboards, NOT volumetric combustion/fluid dynamics,
smoke shadows/multiple scattering or heat-driven local illumination. Immutable
native per-view GPU buffers are currently allocated for each nonempty capture;
pooling/retirement remains an optimization, not a claimed completed feature.
Native120Hz and browser callback cadence differ; shared formula does not imply
identical particle birth positions under different stepping schedules.
The ordinary web and native launch-site heights visibly differ (web~364m,
native25m); shared plume/controller does NOT close terrain/site parity.
Cause located: `env/browser/app.js` loads the default DEM asset before passing
`terrainPatch` into `EngineScene.createDefaultScene`; its localSurfacePoint uses
patch queryLocal/localToWorld. `native/tools/export-rocket-mission.mjs` builds
the same factory WITHOUT terrainPatch; `export-planet-scene.mjs` also exports
base geometry. A shared factory name alone therefore does not establish equal
world inputs. Next terrain work must share the real asset loader/patch across
mission, rendered ground and Jolt, not add a cosmetic height constant.
Stage/payload art, separation gameplay, native rigid ray visibility/XR,
full water/world/atmosphere/lighting and measured performance remain open.

## Publication

Local runtime/build accepted. Remote main06b8550f was freshly fetched and is an
ancestor of this release branch; no force push or main-history replacement is
needed. Main/CI/public verification must be recorded after actual promotion,
not inferred from a branch push or the local captures above.

Promoted f37fe7afa6bfd4bb9d3fb22fddbfd5456c24ac91 to main with one atomic,
non-force push (release branch and main). Actions40317201605 completed SUCCESS:
build-push121552669056 and deploy121553241918 both SUCCESS. One actual release,
no diagnostic Telegram sends or workflow reruns.

Trusted HTTPS verifier PASS for exact revision, build2026-10-26T11:44:31.786Z:
app.e91e62f2a6.js1552994B, character.ea1f1e660b.js843109B,
styles.be87a848e6.css10239B; landing/HTML/declared UI assets also verified.
The unversioned Rocket bindings and WASM were additionally compared BYTE-FOR-BYTE
against Git f37fe7af, not Windows working-copy text:

- JS20230B SHA256 c6a5a8a82beec6c0e9e99989cfb1cbe8a12675128aced7b92a92a6d4cc1f31c7
- WASM126884B SHA256 3c48fe45a83cc4fa01a662d072ae51a6e3995e598e26ff876c77b83632350e84

Public GPU startup NOT accepted in this milestone: existing public1570324372
was blocked by a Browsec premium-server authorization alert. Two notice-dismiss
attempts left the same alert. No extension/login/VPN/security setting changed;
no new browser tab opened. This does not negate executed local GPU/runtime or
trusted public artifact checks, but neither substitutes for public GPU startup.
Local QA and final native app remain menus. A later docs-only main update does
not redeploy; f37fe7af is the runtime revision to verify.
