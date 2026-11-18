# Packaged Rocket Browser Bootstrap Ordering

Dated diagnosis against `%TEMP%/rocket-bootstrap-diagnosis-2026-11-18/results/summary.json`
(`verdict: rocket_blocked`, `firstBlockedStage: post_boot_zero_raf`, `preflightPass: true`).

## Reproducer

Serve an existing packaged `dist` and open
`/ground/?scene=rocket&framePerf=1`. Console records before any WebGPU acquire:

`Scene startup failed: TypeError: Cannot read properties of undefined (reading 'createViewInterestSampler')`
in the hashed classic `app.*.js` bundle. Device session stays at `devicesCreated: 0`,
`rafCount: 0`. Standalone preflight on the same host still passes.

## Cause (confirmed in `tools/build.mjs`)

Source `index.html` document order is: classic scripts through
`env/browser/module-ready.js`, then `type=module` `env/browser/modules.mjs`
(which imports `env/browser/global-relief.mjs` and publishes
`window.EngineGlobalRelief`), then later classics including `env/browser/app.js`.

`env/browser/app.js` calls `EngineGlobalRelief.createViewInterestSampler` inside
`createSceneScope` (top-level of the scene scope, before `EngineBrowserModules.wait`
in `boot()`). Packaged `buildHtml` previously emitted classic `app` **before** the
character/module bundle, so Rocket `createSceneScope` ran with
`EngineGlobalRelief === undefined` and never reached WebGPU acquire.

## Fix

`tools/build.mjs` splits classic scripts at the module boundary, writes
`prelude.*.js` (before) + `app.*.js` (after), and emits HTML as
`prelude` (defer) → `character` (module) → `app` (defer).

`createBuildInfo` / `tools/build-info.mjs` optionally records `bundles.prelude`
while keeping `schemaVersion: 1`. Omitting `prelude` preserves the prior
`app`+`character`+`css` shape for deploy/`verify-web-release` consumers that only
re-validate those three names. Production `build.mjs` now writes the prelude name.

Split IIFE boundary: classics stay `format: 'iife'` with `renameGlobals: false`.
Cross-bundle APIs stay on `window` (`EngineBrowserModules` in prelude,
`EngineFramePerf`/`EngineGlobalRelief` consumed by app). Focused tests cover
assembly order, optional prelude schema, and window-boundary contracts.

## Verification

- `node --test tests/build-info.test.mjs tests/packaged-rocket-startup.test.mjs tests/build-provenance.test.mjs` → 15 pass
- Staged minimal production bundles (no tile copy):
  `%TEMP%/rocket-prelude-stage-2026-11-18T13-02-28-714Z/dist`
  with read-only junctions to parent `gl/dist` `{assets,pkg,shaders,vendor}`
- Owned disposable Chrome + unique loopback `127.0.0.1:48571` / CDP `48572`
  harness evidence:
  `%TEMP%/rocket-prelude-validate-2026-11-18T13-03/results/summary.json`

### Runtime result (this batch)

- `verdict: rocket_raf_seen`, `firstBlockedStage: null`, `consoleErrors: []`
- Preflight adapter: `vendor: nvidia`, `architecture: ampere`, non-fallback
- Rocket sample: `visibility: visible`, `focused: true`, `hasEngineGlobalRelief: true`,
  `devicesCreated: 1`, `rafCount: 8`, `sceneFrameCount: 8`, `gpuFrame.count: 1`,
  boot `100%` / phase `24/24`
- HTML order confirmed: `prelude.afaa59931c.js` → `character.3221518e33.js` →
  `app.60c1f5d550.js`; manifest includes `bundles.prelude`

## Remaining gates

- Full `npm run build` / geodata copy and deploy/`verify-web-release` prelude
  HTML hash check still open (`verify-web-release.mjs` not in this allowlist;
  it currently re-validates only `app`/`character`/`css`).
- This is packaged browser Rocket first-frame evidence on NVIDIA Ampere
  (RTX 3060 Ti class), not MetalFX/native parity, FPS acceptance, or public deploy.
- Shared shader/runtime behavior unchanged; no user tabs/settings touched;
  harness cleaned owned Chrome/server PIDs only.
