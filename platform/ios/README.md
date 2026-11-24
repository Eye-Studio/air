# Ground iPhone host

Thin UIKit host for the shared Rust/winit/wgpu engine and native Jolt. Bundles
the same verified runtime inventory as Android/Windows. Not a WebView or a
second game. Historical device evidence lived on research ancestry; this main
port is source/ABI/staging only until Mac build and device gates run.

Requirements: macOS, Xcode, Node, Rust targets, CMake on PATH, and an external
development signing team. Regenerate the checked-in project with Ruby's
`xcodeproj` gem if needed:

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npm ci --ignore-scripts
ruby platform/ios/generate-project.rb
xcodebuild -project platform/ios/Ground.xcodeproj -scheme Ground \
  -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath platform/ios/DerivedData \
  DEVELOPMENT_TEAM=YOUR_TEAM -allowProvisioningUpdates build
```

Exact source gates (no Mac/Xcode required):

```text
node --test tests/ios-native-host.test.mjs
cargo test --locked --offline --manifest-path native/Cargo.toml --lib platform::assets::
```

`build-rust.sh` builds `libair_native.a` with `native-jolt`, stages shared assets
under `platform/ios/build/<platform>/payload/air-runtime`, then Xcode dittos that
payload into the app Resources. Only arm64 device and Apple Silicon simulator
slices are configured. Serialize device/simulator builds because Cargo generates
shared shaders.

The host provides one UIKit window scene (required by modern iOS SDK). winit
owns `UIApplicationMain`. Rust creates its window in `resumed`; the host attaches
that window to the connected `UIWindowScene` before GPU init. Do not add another
`UIApplicationMain`, renderer, or physics world.

Signing keys and provisioning stay outside Git. Supply the team through Xcode or
`DEVELOPMENT_TEAM`; it is deliberately not hardcoded. Root `.gitignore` already
ignores generated `platform/ios/build/`, `platform/ios/DerivedData/`, and
`platform/ios/Ground.xcodeproj/xcuserdata/`. The Rust build phase invokes
`/bin/sh "${PROJECT_DIR}/build-rust.sh"` so non-executable (100644) clones still
run.
