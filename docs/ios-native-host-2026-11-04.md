# iOS Thin Host Source Checkpoint

## Implemented

- `platform/ios/`: Objective-C main, narrow C header, Info.plist and XcodeGen
  project/scheme. Main calls Rust before UIKit; winit owns UIApplicationMain.
- `native/src/lib.rs`: iOS-only C entry installs the bundle root then uses the
  same run/App/event loop. No parallel gameplay, renderer or WGSL sources.
- `native/src/platform/assets.rs`: Android and iOS share explicit packaged-root
  ownership; mobile never borrows environment/developer/executable fallbacks.
- `tools/build-ios-native.mjs`: arm64 device/Apple-Silicon simulator plans;
  Xcode SDK identity, installed target/tools, locked release/staticlib with Jolt,
  actual archive/symbol checks, hashed bundle staging and scoped output ownership.
  Cargo's crate-type override avoids adding staticlib to every platform build.
- `tools/native-runtime-assets-package.mjs`: existing Android allowlist/hash/
  budgets/manifest semantics extracted into a platform-neutral implementation.
  Android remains a compatible thin wrapper; its payload and manifest equality
  are tested against the generic path.

The toolchain file path/content remain stable between builds. All cc-rs/bindgen
target spellings and host/target compiler overrides are sanitized before setting
the selected Xcode compilers/SDK. Previous success report is invalidated before
fallible SDK/tool checks. Output replacement is limited to the owned bundle's
air-runtime child; unknown directories and linked paths are rejected. Ownership
is not success: the manifest is copied last, and the build must complete before
Xcode linking/signing. No certificate, key, team or provisioning data is committed.

## Evidence And Limits

Actual Windows Cargo asset-root tests:11passed in0.01s, test build6.11s.
Actual offline Windows gl-native Cargo check passed3.876s. These checks exercise
desktop/common code; they do NOT compile iOS-only cfgs or link UIKit/Metal/Jolt.
Full Node suite3363tests/3308passed/55skipped/0failed58954.6356ms after JSON host
spec conversion. Later shared mobile-mount helper/test and successful-staging
cleanup have final focused16passed349.2753ms; final native asset-root12passed
0.01s, Android ARM64 offline check passed1.24s. The earlier full suite does not
establish execution of these late Rust-only cfg branches. Shader assembly check
also passed; it is not iOS pipeline compilation or GPU execution.
Node tests cover plans, early non-Mac refusal, compiler override isolation,
stale-report invalidation, source wiring and exact generic/Android fixture bytes.
Source text assertions are not Xcode generation, C ABI execution or runtime proof.

Aristotle audited iOS dependencies, extracted neutral asset staging and reviewed
the host. Two findings (compiler override priority and stale reports) fixed and
independently rechecked. Coordinator implemented host/tool/integration/checks.
No paid Cursor retry under the documented provider circuit breaker.

No Xcode exists on this Windows host. No iOS archive, generated .xcodeproj, app,
signature, IPA, simulator image, physical iPhone image/FPS or lifecycle acceptance
is claimed. `ios-build-report.json` records only a completed archive/assets
stage; xcodeLinked/signed/installed/runtimeAccepted stay false. No browser shader,
production settings, public deployment, Earth FPS or XR readiness changed.

Mac clone/build/signing instructions and open acceptance gates:
`platform/ios/README.md`. Full native parity/performance/geography/water/mobile/
three VR routes/store goals remain active and incomplete. Primary Earth GPU
performance remains first; this is independent source preparation, not a fix.
