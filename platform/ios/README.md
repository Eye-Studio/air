# Ground iPhone host

This internal development host links the existing Rust/winit/wgpu engine and
native Jolt. It bundles the shared verified runtime inventory; it is not a
WebView or a separate game implementation.

Requirements: Xcode, Node, Rust, CMake on PATH, and a development signing team.
The checked-in project can be regenerated with Ruby's `xcodeproj` gem:

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npm ci --ignore-scripts
ruby platform/ios/generate-project.rb
xcodebuild -project platform/ios/Ground.xcodeproj -scheme Ground \
  -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath platform/ios/DerivedData \
  DEVELOPMENT_TEAM=YOUR_TEAM -allowProvisioningUpdates build
```

`build-rust.sh` builds native Jolt and the shared engine, then packages the same
asset inventory used by Android. Debug uses the Rust dev profile; Release uses
the optimized Rust release profile including dependencies. This is still an
internal development-signed build, not a store release.
Only arm64 device and Apple Silicon simulator slices are configured. Serialize
device/simulator builds because Cargo generates shared shaders.

The host provides a single UIKit window scene (required by SDK/iOS 27), while
winit owns UIApplicationMain and the game event loop. Rust creates its window
in `resumed`; the host attaches that window to the connected UIWindowScene
and applies scene bounds before GPU initialization. Do not add another
UIApplicationMain or another renderer/physics instance.

Signing keys and provisioning profiles stay outside the repository. Supply the
team through Xcode or `DEVELOPMENT_TEAM`; it is deliberately not hardcoded.
