# Ground iPhone host

Thin UIKit host for the shared Rust/winit/wgpu engine and native Jolt. Bundles
the same verified runtime inventory as Android/Windows. Not a WebView or a
second game. Historical device evidence lived on research ancestry; this main
port is source/ABI/staging only until Mac build and device gates run.

Requirements: macOS, Xcode, Node, Rust targets, CMake on PATH, and an external
development signing team. Signing keys and provisioning stay outside Git;
supply the team through Xcode or `DEVELOPMENT_TEAM`.

## Build the checked-in project (no Ruby)

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npm ci --ignore-scripts
```

Run simulator first, then device so shared shader generation from Cargo stays
serialized across the two platform slices:

```sh
# Apple Silicon simulator
xcodebuild -project platform/ios/Ground.xcodeproj -scheme Ground \
  -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 16' \
  -derivedDataPath platform/ios/DerivedData \
  DEVELOPMENT_TEAM=YOUR_TEAM -allowProvisioningUpdates build

# Physical device archive slice (generic destination)
xcodebuild -project platform/ios/Ground.xcodeproj -scheme Ground \
  -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath platform/ios/DerivedData \
  DEVELOPMENT_TEAM=YOUR_TEAM -allowProvisioningUpdates build
```

Replace `YOUR_TEAM` with your Apple development team id (10-character string).
No credentials belong in the repository.

## Optional: regenerate `Ground.xcodeproj`

Only when pbxproj sources change. Normal builds use the checked-in project.

```sh
gem install xcodeproj   # once, if Ruby gem is not already present
ruby platform/ios/generate-project.rb
```

## Exact source gates (no Mac/Xcode required)

```text
node --test tests/ios-native-host.test.mjs
cargo test --locked --offline --manifest-path native/Cargo.toml --lib platform::assets::
```

`build-rust.sh` builds `libair_native.a` with `native-jolt`, resolves the Cargo
artifact directory with `cargo metadata` (honors `CARGO_TARGET_DIR` and
`.cargo/config.toml` `build.target-dir`), copies the staticlib from that path,
then stages shared assets under `platform/ios/build/<platform>/payload/air-runtime`.
Xcode dittos that payload into the app Resources. Only arm64 device and Apple
Silicon simulator slices are configured.

The host provides one UIKit window scene (required by modern iOS SDK). winit
owns `UIApplicationMain`. Rust creates its window in `resumed`; the host attaches
that window to the connected `UIWindowScene` before GPU init. Do not add another
`UIApplicationMain`, renderer, or physics world.

Root `.gitignore` already ignores generated `platform/ios/build/`,
`platform/ios/DerivedData/`, and `platform/ios/Ground.xcodeproj/xcuserdata/`.
The Rust build phase invokes `/bin/sh "${PROJECT_DIR}/build-rust.sh"` so
non-executable (100644) clones still run.