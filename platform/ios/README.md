# Ground iPhone host

Thin UIKit host for the shared Rust/winit/wgpu engine and native Jolt. Bundles
the same verified runtime inventory as Android/Windows. Not a WebView or a
second game. **At this ref there is no checked-in Mac build or on-device runtime
evidence** — only source, ABI, and staging contracts. Do not treat Cargo/Naga
success, an IPA, App Store readiness, or Metal runtime quality as proven here.

## Install on a real iPhone (first path)

Use the checked-in `platform/ios/Ground.xcodeproj` and shared **Ground** scheme
(`Ground.app`). Do not regenerate the project or commit generated artifacts for
a normal first install.

1. **Clone** the repo on a Mac and `cd` to the repository root.
2. **Install prerequisites** (once per machine):
   - **Xcode** with the iOS SDK (deployment target **iOS 16.0**, see
     `IPHONEOS_DEPLOYMENT_TARGET` in `build-rust.sh` and `project.pbxproj`).
   - **Rust**: `rustup` and
     `rustup target add aarch64-apple-ios`
     (add `aarch64-apple-ios-sim` only if you build for the simulator).
   - **Node.js** on `PATH` — `build-rust.sh` runs `node` for mission export and
     `platform/ios/stage-assets.mjs` (repo `package.json` dependencies).
   - **CMake** on `PATH` — `native-jolt` builds Jolt via `joltc-sys`/`cmake`.
   - From the repo root: `npm ci` (installs Node modules used by staging scripts).
3. **Open** `platform/ios/Ground.xcodeproj` in Xcode.
4. **Signing**: select the **Ground** target → **Signing & Capabilities** →
   **Automatically manage signing** (already `CODE_SIGN_STYLE = Automatic` in
   the project). Choose your **Team** (Apple Developer account). Keys,
   certificates, and provisioning profiles stay **outside Git**; the project
   intentionally omits `DEVELOPMENT_TEAM` and profile IDs.
5. **Device**: connect the iPhone via USB, unlock it, trust the Mac if prompted.
   Select the phone as the run destination (not a simulator).
6. **Run** (⌘R). Xcode runs the **Run Script** phase `build-rust.sh`, which
   cross-compiles `libair_native.a` (`--features native-jolt`), writes outputs
   under `platform/ios/build/<iphoneos|iphonesimulator>/`, stages shared assets
   to `.../payload/air-runtime`, then links and copies the payload into the app
   **Resources**. Only **arm64** device and Apple Silicon simulator slices are
   configured. Avoid alternating device and simulator builds in parallel — Cargo
   shares `native/shaders/generated/`.

Record Mac/Xcode version, device model, iOS version, and console/GPU notes for
this ref when you complete a device run. That evidence is still an open gate.

## Generated output and Git

These paths are **local build caches** — already listed in the **root**
`.gitignore`. Do not add them to Git:

| Ignored path | Contents |
| --- | --- |
| `platform/ios/build/` | Rust static lib, staged `payload/air-runtime`, etc. |
| `platform/ios/DerivedData/` | Xcode derived data (if you set a custom path) |
| `platform/ios/Ground.xcodeproj/xcuserdata/` | Per-user Xcode UI state |
| `native/target/` | Cargo artifacts (including iOS cross-compile outputs) |
| `native/shaders/generated/` | Shared shader generation between targets |
| `node_modules/` | Node deps for staging scripts |

Also ignored globally: Android build dirs, large world imagery/terrain caches,
`dist/`, `.air-agents/`, etc. (see root `.gitignore`).

## Optional: regenerate Xcode project

If you change native sources wired through `generate-project.rb`, you may
regenerate (requires Ruby gem `xcodeproj`):

```sh
ruby platform/ios/generate-project.rb
```

Review the diff to `Ground.xcodeproj` before committing; regeneration is not
part of the first-install path.

## Optional: command-line build

Equivalent to an Xcode build for automation (substitute your team ID):

```sh
xcodebuild -project platform/ios/Ground.xcodeproj -scheme Ground \
  -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath platform/ios/DerivedData \
  DEVELOPMENT_TEAM=YOUR_TEAM_ID -allowProvisioningUpdates build
```

## Source gates (no Mac/Xcode required)

```text
node --test tests/ios-native-host.test.mjs
cargo test --locked --offline --manifest-path native/Cargo.toml --lib platform::assets::
```

## Host architecture

One UIKit window scene (required by modern iOS SDK). winit owns the event loop
via `air_ios_main`; Rust creates its window in `resumed`; the host attaches
that view to the connected `UIWindowScene` before GPU init. Do not add another
`UIApplicationMain`, renderer, or physics world.