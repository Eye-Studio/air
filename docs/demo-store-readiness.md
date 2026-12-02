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
  **2026-12-02 offline BMNG receipt (`a707b2cb1`, docs/handoff only):** release
  Cargo offline with `native-jolt` and `openxr-vulkan`; staged manifest total
  1,085,320,273 B; BMNG metadata+JPEG 44,205 files / 975,057,361 B; JPEG
  43,688 / 967,641,715 B; manifest SHA-256
  `6c8df0166ea5bebd64af74e35a1b99fec591f4af9ce2b5f81563a8a8eccb07e7`.
  Reported package-local `GROUND.exe` Earth descent QA (Vulkan RTX 3060 Ti, no
  resource/BMNG env) published z3–z7; CPU upload-submit 0.548–0.963 ms only.
  `DependencyAudit` lists dynamic CRT (`msvcp140.dll`, `vcruntime140.dll`,
  `vcruntime140_1.dll`; `staticVcImportsAbsent=false`); DXC dynamic load not
  inspected. No FPS, visual acceptance, network-offline proof, clean machine,
  or store upload. Next: static CRT or prerequisites doc plus clean-machine
  Vulkan/DX12 smoke. Handoff: `docs/agent-status.md` (same date section).
  **Static MSVC CRT (opt-in, build-only wiring 2026-12-02):** set
  `RUSTFLAGS=-Ctarget-feature=+crt-static` (or equivalent `rustflags` in
  `.cargo/config.toml`) for the same `gl-native` release/`native-jolt` build;
  `joltc-sys` then passes `cmake::Config::static_crt(true)` and CMake cache
  `-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded` at configure time when
  `CARGO_CFG_TARGET_FEATURE` contains `crt-static`, aligning vendored Jolt
  Release `/MT` with Rust (CMP0091; avoids LNK2038 when only
  `USE_STATIC_MSVC_RUNTIME_LIBRARY` and cmake-rs `/MT` flags were set without the
  property). Stage with `node tools/native-demo-package.mjs …
  --require-static-crt` only after a successful link; the gate checks PE imports
  (`staticVcImportsAbsent`) and does not prove runtime play, FPS, or clean-machine
  closure. No static-CRT build was run in this worktree.
  **Static package follow-up (`77470dd96`, 2026-12-02):** offline Windows
  release with Jolt and OpenXR/Vulkan; 24 manifest entries / 110,539,392 B.
  All entry sizes and SHA-256 digests verified; inventory contains no
  unlisted files other than the manifest. PE audit found no Visual C++
  runtime imports or unclassified imports. No bundled DXC or offline BMNG
  pyramid. From an unrelated working directory without resource overrides,
  the Lab reported base and reflections readiness on RTX 3060 Ti in
  1.15 s (Vulkan) and 7.25 s (DX12), with uncontrolled caches. This is
  same-machine startup evidence, not clean-machine, image, FPS, or store
  acceptance. `publicationReady` remains false.
  **2026-12-02 Khronos OpenXR loader (opt-in, tooling only):** flag
  `--openxr-khronos-loader-nupkg <absolute-OpenXR.Loader.1.1.65.nupkg>` on
  `tools/native-demo-package.mjs` accepts **only** a local
  `OpenXR.Loader.1.1.65.nupkg` with pinned SHA-256
  `05638c526f07ba3a5f1084bbc3308d654d5167f844ffa1e35515325cb72e0c34`,
  extracts **only** `native/x64/release/bin/openxr_loader.dll`, stages
  `openxr_loader.dll` beside `GROUND.exe`, and optionally stages a pinned
  Apache-2.0 notice under `notices/third-party/khronos-openxr-loader/1.1.65/`
  when the operator passes
  `--openxr-khronos-loader-license <absolute-Apache-2.0.txt>` (offline bytes
  only; SHA-256 `d3910dee6fe9fe134856d76268fe82adb1ade1ecf51b3568b7da6b94894b88f3`,
  10283 B from OpenXR-SDK-Source `release-1.1.65/LICENSES/Apache-2.0.txt`; no
  download). Loader-only opt-in (no license flag) remains local-QA staging.
  Requires Cargo artifact
  features to include `openxr-vulkan`; rejects vendor/Steam `.dll` inputs and
  any nupkg basename/hash/archive-path mismatch; no download or
  `publicationReady` change. Default staging omits the loader. Logic:
  `tools/windows-openxr-loader-package.mjs`;
  `node --test tests/windows-openxr-loader-package.test.mjs` (fixtures only;
  no real nupkg, install, runtime, or CI). Prior reported loader+PICO runtime
  used Steam-provided DLL—not packaged here and not headset acceptance.
  **2026-12-02 DXC pair staging (tooling only):** opt-in
  `--dxc-runtime-dir <absolute-redist-directory>` on
  `tools/native-demo-package.mjs` validates caller-supplied
  `dxcompiler.dll` + `dxil.dll` (x64 PE32+ DLL, bounded size, SHA-256) before
  creating output and stages exact bytes beside `GROUND.exe` per
  `native/src/gfx/dxc_discovery.rs`. Manifest records names/size/hash only
  (`dxcRuntimePair`); no SDK auto-find, download, or `publicationReady` change.
  Reported DX12 `WGPU_BACKEND=dx12` with SDK DXC published BMNG z3–z7
  (`docs/agent-status.md`, upload-submit ~1.3–1.5 ms CPU); without packaged DXC,
  FXC fallback can stall shader work (~55s cap observed before Earth descent
  proceeds—clean machine, redistribution rights, and sustained DX12/DXC play
  remain open). No real redist copy, build, launch, or CI in this worktree.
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

**2026-12-02 Windows BMNG offline package (reported):** build `a707b2cb1`; package
hashes/sizes as Gate 1 note; GPU witness limited to indexed publication timing on
one Vulkan host; `publicationReady=false`. Open: CRT/prerequisites closure, clean
machine, frame percentiles, rights, Steam/VK/PS gates unchanged.
