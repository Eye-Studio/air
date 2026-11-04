# Demo Store Readiness

Static-runtime successor: `docs/windows-static-crt-demo-2026-11-04.md`. Actual
optimized/Jolt EXE and21file staging now have zero normal/delay VC runtime imports,
verified by bounded parser and independent dumpbin. No clean-machine/runtime/
store/DXC/rights acceptance follows. The earlier package's VC imports below are
historical, not the new artifact's state. iOS host source also now exists; see
`docs/ios-native-host-2026-11-04.md`, still no iOS compile/install acceptance.

Successor2026-11-04: docs/windows-demo-package-2026-11-04.md records an actual
optimized/Jolt Windows artifact +16-asset allowlisted staging, hashes and Lab
window observation. The runtime path blocker is fixed; package publication is
still false pending dependency/rights/clean-machine/parity/store gates. Do not
read the dated unchecked baseline below as current code truth.

Checked 2026-11-04. Preparation checklist only; every unchecked gate is OPEN.
No account creation, upload, publication, build, certification or SDK download
was performed for this checklist reconciliation. Referenced successor records
describe their own earlier builds/toolchain work, not store acceptance.
Official documentation establishes a route, not this game's runtime acceptance.

## Gate 0: Scope, Ownership And Rights

- [ ] Owner selects an explicit Windows demo scope, supported hardware and exit point.
- [ ] Confirm publisher authority, platform account access, agreements and required business details.
- [ ] Inventory redistribution rights for code, fonts, audio, models and geographic assets; ship notices/attribution.
- [ ] Prepare truthful title, descriptions, capsule/icon art, screenshots, trailer, languages and support contact.
- [ ] Review content/age disclosures, privacy, network dependencies and demo save-data policy.
- [ ] Do not advertise Android/iOS native installs, XR modes or PlayStation support from this checklist.

Android host source now exists in `platform/android/`: a NativeActivity Gradle
application consuming the shared `air_native` library in `native/src/lib.rs`.
`docs/android-gradle-host-2026-11-04.md` records pinned toolchain/configuration
and successful Gradle task enumeration, with corrected native linking still
pending at that checkpoint. Packaged asset adapter/staging source also exists;
configuration and host CPU checks are not linked-library/APK/device acceptance.
Release variants are disabled and debug signing is not publisher signing.

No accepted Android install, iOS host/IPA or XR route is established here.
`docs/mobile-and-xr-readiness.md` retains the three independent XR gates;
the historical PC/SteamVR/Pico summary failed its sustained visible-HMD gate,
and Android host source does not establish standalone OpenXR or non-Steam
streaming. The description in `native/Cargo.toml` alone is not platform support
evidence; the shared native host uses wgpu 24. All original unchecked gates below
remain open, including rights, clean-machine delivery and store approval.

## Gate 1: Portable Artifact Before Store Delivery

- [ ] Remove development-checkout assumptions before accepting a release package.
- [x] Runtime compile-machine root removed: platform resource mount now selects
  installed assets; release has no checkout fallback (see successor evidence).
- [ ] Audit other runtime asset paths, including `native/src/rocket.rs` and
  `native/src/scene/rigid_asset.rs`; use a validated installed asset root, not the build machine.
- [ ] Stage an allowlisted executable, required runtime libraries, assets and licenses with hashes.
- [ ] Exclude source trees, credentials, SDKs, caches and developer-only files from distribution.
- [ ] Install on a clean Windows machine without the checkout, Rust/Node or developer caches.
- [ ] Test non-admin launch, paths with spaces/non-ASCII, arbitrary working directory and writable saves/logs.
- [ ] Verify startup, menu, demo gameplay, input/controller, audio, save/relaunch, exit and missing-network behavior.
- [ ] Record artifact hash, OS/GPU/driver, settings, resolution, screenshots and error logs.
- [ ] Measure frame-time percentiles, startup, memory and sustained play on declared minimum hardware.
- [ ] Test upgrade, uninstall and save retention; record failures and retest the exact corrected artifact.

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
