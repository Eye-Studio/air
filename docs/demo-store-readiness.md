# Demo Store Readiness

Initial checklist2026-11-04; desktop resource/staging update2026-11-06.
Every unchecked gate is OPEN. Native build/staging evidence is linked below;
no store account creation, upload, publication, certification or SDK download
was performed by this preparation.
Official documentation establishes a route, not this game's runtime acceptance.

## Gate 0: Scope, Ownership And Rights

- [ ] Owner selects an explicit Windows demo scope, supported hardware and exit point.
- [ ] Confirm publisher authority, platform account access, agreements and required business details.
- [ ] Inventory redistribution rights for code, fonts, audio, models and geographic assets; ship notices/attribution.
- [ ] Prepare truthful title, descriptions, capsule/icon art, screenshots, trailer, languages and support contact.
- [ ] Review content/age disclosures, privacy, network dependencies and demo save-data policy.
- [ ] Do not advertise Android/iOS native installs, XR modes or PlayStation support from this checklist.

Android has a thin NativeActivity host and an internal debug ARM64 APK, not
accepted physical-device/store support. iOS/XR package gates remain open.
The native host uses wgpu24; Cargo descriptions alone are not support evidence.

## Gate 1: Portable Artifact Before Store Delivery

- [x] Desktop resource discovery no longer depends on the source checkout in
  release builds; textures/character/rigid/rocket readers use the platform mount.
  Scope and CPU relocation evidence: `docs/native-resource-mount-2026-11-05.md`.
  This is not clean-machine installed-game acceptance.
- [ ] Stage an allowlisted executable, required runtime libraries, assets and licenses with hashes.
  `tools/native-demo-package.mjs` stages optimized native-Jolt Cargo artifacts,
  authored asset closure and existing notices, audits PE imports and records
  hashes. It does not supply missing runtime DLLs or clear redistribution rights;
  `publicationReady` remains false. See `docs/windows-demo-package-2026-11-06.md`.
- [ ] Exclude source trees, credentials, SDKs, caches and developer-only files from distribution.
- [ ] Install on a clean Windows machine without the checkout, Rust/Node or developer caches.
- [ ] Test non-admin launch, paths with spaces/non-ASCII, arbitrary working directory and writable saves/logs.
- [ ] Verify startup, menu, demo gameplay, input/controller, audio, save/relaunch, exit and missing-network behavior.
- [ ] Record artifact hash, OS/GPU/driver, settings, resolution, screenshots and error logs.
- [ ] Measure frame-time percentiles, startup, memory and sustained play on declared minimum hardware.
- [ ] Test upgrade, uninstall and save retention; record failures and retest the exact corrected artifact.
- [x] Offline clean-host smoke **plan** CLI exists for an exact
  `verifyNativeDemoPackage` inventory: `tools/plan-native-demo-host-smoke.mjs`.
  It binds `GROUND.exe` SHA-256, lists needed VC imports (PE bytes or manifest
  audit), separates Vulkan vs DX12/DXC vs FXC evidence lanes, and encodes
  no-developer-cache, unsigned/quarantined MotW, non-admin, arbitrary-cwd and
  frame/lifecycle checks. Output JSON stays `publicationReady:false` /
  `cleanMachineAccepted:false`; the planner never launches the binary, installs,
  supplies DLLs, clears quarantine, runs SteamCMD/CI/upload or claims clean-host
  results. Fixture tests: `tests/plan-native-demo-host-smoke.test.mjs`.
  Clean-machine execution gates above remain OPEN.

## Gate 2: Steam Demo And SteamPipe

Official: [Demos](https://partner.steamgames.com/doc/store/application/demos),
[Uploading / SteamPipe](https://partner.steamgames.com/doc/sdk/uploading).

- [ ] Authorized owner configures a separate Demo AppID linked to the base-game AppID.
- [ ] Configure demo depots, testing entitlements and launch executable/arguments/working directory.
- [ ] Start from `release/steam/README.md`, `app_build_demo.vdf.in` and `depot_build_windows.vdf.in`.
- [ ] Replace every placeholder privately with actual demo/depot IDs and curated staging paths.
- [ ] Retain `Preview 1` initially: it produces manifests/logs, not an upload or installed demo.
- [ ] Inspect preview file mappings for completeness and secrets; retain reviewed manifest evidence.
- [ ] Only after separate authorization, upload and test a restricted branch; do not auto-promote public content.
- [ ] Install through Steam on a clean tester account/machine and repeat Gate 1 with the delivered build ID.
- [ ] Complete the applicable demo/store review checklist; owner approves any later release action separately.

## Gate 3: VK Play Client Versus Browser

Official: [Project Creation (PDF)](https://documentation.vkplay.ru/hotbox/devdocs/pdfcopy/en/1100.pdf).
The documented Client type launches through Game Center; Browser runs in a browser.

- [ ] Owner chooses the intended project type and verifies current dashboard terms and demo distribution options.
- [ ] Client route requires Gate 1's portable artifact plus actual Game Center install/launch/update testing.
- [ ] Browser route requires hosted HTTPS delivery and WebGPU/device compatibility testing; it is not a native installer.
- [ ] Do not infer a WebGL fallback, embedded-browser WebGPU support or client compatibility from the type selector.
- [ ] Prepare the game card, supported OS/languages, rights evidence and required moderation submissions.
- [ ] Retain exact delivered-version, download/launch/error and performance evidence before claiming readiness.

## Gate 4: PlayStation Approval And Private Platform Work

Official: [PlayStation Partners](https://partners.playstation.net/),
[Showing Your Game to PlayStation](https://sonyinteractive.com/en/news/blog/showing-your-game-to-playstation/).
Sony's public route starts with registration/project plan, approval and the GDPA before full development resources.

- [ ] Authorized studio owner completes partner approval and applicable agreements; public guidance is not approval.
- [ ] Confirm title/demo submission requirements, target hardware and access to approved development/test hardware.
- [ ] Obtain permitted private SDK/toolchain/documentation access through Sony; keep proprietary material out of this repo.
- [ ] Scope a real platform host/render/input/audio/storage/lifecycle port; desktop wgpu does not establish console support.
- [ ] Build and validate only in the approved environment, then test on authorized hardware against private requirements.
- [ ] Complete applicable compliance, accessibility, store metadata and submission/review gates before release claims.

## Acceptance Record

For each gate retain owner, dated evidence, artifact/build identity, tested environment and open failures.
Source/template readiness, portable execution, store delivery, performance and certification are separate outcomes.
All runtime/store gates above remain unaccepted by this document; mobile/preflight/VR work belongs to the coordinator.
