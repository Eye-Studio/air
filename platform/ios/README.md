# Native iOS Host Candidate

Cargo needs access outside Xcode's declared script input lists; the build-script
sandbox is disabled for this target only. The iOS app sandbox and system security
settings are unchanged. The script does not dump environment variables to logs.

This host calls the existing Rust App/winit/wgpu/Metal code. It is not a WebView,
another game, an IPA, or an accepted iPhone release. It has not been compiled by
Xcode or run on an Apple device in this Windows workspace.

## On An Apple-Silicon Mac

Install Xcode from Apple and complete its first-run setup yourself. Select its
developer directory in Xcode settings if command-line tools point elsewhere.
Install a current stable Rust toolchain and Node LTS, then:

```sh
brew install xcodegen cmake ninja llvm
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
git clone --branch codex/fine-parent-domain-trace-20261104 https://github.com/Eye-Studio/air.git
cd air
node --test tests/ios-native-host.test.mjs tests/native-runtime-assets-package.test.mjs
cd platform/ios
xcodegen generate --spec project.json
LIBCLANG_PATH="$(brew --prefix llvm)/lib" xcodebuild \
  -project AirGround.xcodeproj -scheme AirGround -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

This deliberately supports arm64 device and Apple-Silicon simulator only. It
does not substitute a Mac executable for the iPhone target. Dependencies are
locked but may be downloaded on the first Mac build; Cargo and CMake use two
jobs. The first build also generates the shared WGSL and scene data.

The pre-build phase uses `cargo rustc --crate-type staticlib` so desktop and
Android crate outputs do not change. It verifies the actual archive/entry
symbol, stages the common hashed asset allowlist and copies it into the app's
`air-runtime` directory. No checkout/environment fallback exists on iOS.
The compiler/toolchain path stays stable between builds. Shader/device-driver
caching is separate and not established by this host preparation.

## Device And Signing

Set your own Development Team and, if necessary, your own unique bundle ID in
Xcode. No team, provisioning profile, password or key is stored in this repo.
For a command-line device build, pass `DEVELOPMENT_TEAM=YOUR_TEAM` and the
selected `PRODUCT_BUNDLE_IDENTIFIER` explicitly to xcodebuild with `-sdk iphoneos`.
Use Xcode to pair/trust the iPhone, resolve signing and install/run. Do not call
the unsigned simulator output an installable device application.

## Acceptance Still Required

The Node checks validate source/plan contracts only. Windows Cargo checks do not
compile iOS-only cfgs. Mac must first prove Cargo/Jolt static linking, Xcode host
link and the bundle's asset contents. Then test a simulator and a real iPhone:
menu/Lab/all scenes, touch and safe-area behavior, background/resume/surface
recreation, memory, images, GPU errors, frame time and thermal stability.
Native/browser feature parity, Earth performance, XR and store acceptance remain
open. This app has no standalone OpenXR/WebXR implementation merely by being iOS.

`ios-build-report.json` under Xcode DerivedSources records the Rust/archive stage
only: `xcodeLinked`, `signed`, `installed`, and `runtimeAccepted` remain false.
Generated Xcode projects and private signing files are ignored by Git.

References: [winit iOS host model](https://docs.rs/winit/latest/winit/platform/ios/index.html),
[Cargo crate-type override](https://doc.rust-lang.org/cargo/commands/cargo-rustc.html#compilation-options),
[XcodeGen](https://github.com/yonaskolb/XcodeGen).
