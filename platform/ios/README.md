# Ground iPhone host

Thin UIKit host for the shared Rust/winit/wgpu engine and native Jolt. Bundles
the same verified runtime inventory as Android/Windows. Not a WebView or a
second game. Source/ABI/staging on the integration branch below; Mac build,
simulator/device run, and gameplay acceptance are separate gates.

## Integration branch (source-verified checkout)

```sh
git clone --branch codex/native-earth-overview-runtime-qa https://github.com/Eye-Studio/air.git
cd air
```

Do not assume `origin/main` at an arbitrary revision includes
`platform/ios/Ground.xcodeproj`; use this branch (or a descendant that still
contains the same paths) for the handoff described here.

## Before opening Xcode (any OS)

```sh
node tools/mobile-preflight.mjs    # exits 2; JSON inventory, not a build
node --test tests/ios-native-host.test.mjs tests/mobile-preflight.test.mjs
```

On macOS, preflight JSON also includes `apple.xcode`, `apple.iosSdk`, and
`apple.simulatorSdk` when `xcodebuild`/`xcrun` are on PATH. Off Mac, `apple.note`
documents that signing/build/device validation needs Xcode on Apple hardware.

Requirements for an actual build: macOS with Xcode, Node, Rust (`aarch64-apple-ios`
and `aarch64-apple-ios-sim`), CMake on PATH. The checked-in `project.pbxproj`
uses `CODE_SIGN_STYLE = Automatic` and **omits** `DEVELOPMENT_TEAM` and
provisioning profiles (no signing secrets in Git). Your team id is supplied
locally in Xcode or via `DEVELOPMENT_TEAM` on the command line.

## Build the checked-in project (no Ruby)

Open `platform/ios/Ground.xcodeproj`, scheme **Ground** (`Ground.app`).

Build phases (from checked-in `project.pbxproj`):

1. **Build shared Rust engine** — shell `/bin/sh "${PROJECT_DIR}/build-rust.sh"`
   (non-executable clone-safe). Builds `libair_native.a` with `--features native-jolt`
   for `iphoneos` (`aarch64-apple-ios`) or `iphonesimulator` (`aarch64-apple-ios-sim`),
   resolves Cargo `target_directory` via `cargo metadata`, stages assets under
   `platform/ios/build/<PLATFORM_NAME>/`.
2. **Bundle verified runtime assets** — `ditto` of
   `build/${PLATFORM_NAME}/payload/air-runtime` into the app Resources.
3. **Compile** `main.m` / **Link** `-lair_native` plus `-lc++`, `-liconv`, `-lresolv`.

`IPHONEOS_DEPLOYMENT_TARGET = 16.0`; `ARCHS = arm64`; `TARGETED_DEVICE_FAMILY = 1`
(iPhone). `ENABLE_USER_SCRIPT_SANDBOXING = NO` so the Rust script can run.

## Build order on Mac

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npm ci --ignore-scripts
```

Run **Apple Silicon simulator** first, then **physical device**, so Cargo shader
generation stays serialized across the two platform slices.

### 1) Simulator first (Apple Silicon Mac)

**Xcode GUI:** select an installed **iOS Simulator** destination (e.g. iPhone 16),
then Product → Run. Device provisioning is not needed for this simulator check.

**CLI alternative** (same scheme, local `DerivedData`):

```sh
xcodebuild -project platform/ios/Ground.xcodeproj -scheme Ground \
  -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 16' \
  -derivedDataPath platform/ios/DerivedData \
  CODE_SIGNING_ALLOWED=NO build
```

Use `xcrun simctl list devices booted` to identify a booted simulator. With one
simulator booted, install and launch the built app separately:

```sh
xcrun simctl install booted platform/ios/DerivedData/Build/Products/Debug-iphonesimulator/Ground.app
xcrun simctl launch booted ru.eye-studio.ground
```

Simulator success means **Debug build and launch**, verified bundled
`air-runtime`, and a rendered scene, not store-ready packaging or sustained FPS.

### 2) Physical device (signing required)

Register the device in your Apple developer account, set **Signing & Capabilities**
→ Team in Xcode for target **Ground**, or use CLI with an explicit team:

```sh
xcodebuild -project platform/ios/Ground.xcodeproj -scheme Ground \
  -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath platform/ios/DerivedData \
  DEVELOPMENT_TEAM=YOUR_TEAM -allowProvisioningUpdates build
```

Then Run from Xcode to the connected iPhone. Device success is **install + launch +
first Metal frame** on hardware you trust; it is **not** documented here as closed
thermal, touch, background/resume, or App Store acceptance. **No IPA or ad hoc
distribution recipe is promised** from this README alone.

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

## Unresolved runtime gates (honest scope)

Source tests certify host wiring, pbxproj structure, asset staging contracts,
and preflight JSON shape. They do **not** certify: Mac `xcodebuild` on your
machine, simulator/device imagery, gameplay, GPU performance, TestFlight, or IPA
export. Record Mac evidence (build log snippet, simulator/device launch) locally;
do not treat Windows/Linux test passes as iPhone acceptance.
