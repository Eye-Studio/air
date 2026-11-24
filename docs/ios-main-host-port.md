# iOS Thin Host Main Port

Selective port onto pinned current main (`b36d5e55`) from verified research hosts
`8b2009a11` (thin iOS + shared staging) and `355e83811` (UIScene attach + Jolt
archive bundling), guided by `mobile-promotion-dependencies-2026-11-12.md`.
No Android renderer, Specular, PostDof, frame-gen, health, or shared-shader
imports. No blind cherry-pick of the research tree.

## Implemented paths

- `platform/ios/`: ObjC `main` + `GroundSceneDelegate`, Info.plist scene
  manifesto, checked-in `Ground.xcodeproj`, `build-rust.sh`, shared
  `stage-assets.mjs`, optional `generate-project.rb`, ABI header.
- `native/Cargo.toml`: `staticlib` crate type for the iOS archive link.
- `native/src/lib.rs`: `air_ios_main(resource_root, attach_view)` installs the
  packaged root, stores the host attach callback, enters the shared App loop;
  `resumed` attaches the winit UIView to the UIKit scene before GPU init;
  iOS-only WaitUntil redraw scheduling. Desktop/Android callers unchanged.
- `native/vendor/joltc-sys/build.rs`: iOS-only `static=` link of Jolt/joltc
  into the Rust staticlib; Android `c++_shared` path preserved.
- Shared `AssetRoot` mobile packaged-root policy already present; tests use the
  `Ground.app/air-runtime` layout. Inventory comment documents iOS sharing.

## Exact gates (this worker)

```text
node --test tests/ios-native-host.test.mjs
cargo test --locked --offline --manifest-path native/Cargo.toml --lib platform::assets::
```

Mac build (not run here): see `platform/ios/README.md`. Requires Xcode, Rust
iOS targets, CMake/libclang, external `DEVELOPMENT_TEAM`.

## Evidence / limits

- `node --test tests/ios-native-host.test.mjs`: 4/4 PASS (static source/ABI/
  staging contracts only).
- `cargo test --locked --offline --manifest-path native/Cargo.toml --lib platform::assets::`:
  FAIL exit 101 — `native/build.rs` forest export needs package `pngjs`; no
  install performed (task forbids installs). Not an iOS ABI regression.
- Historical device Lab evidence stays on research ancestry; not this revision's
  runtime acceptance. No Mac build/signing/device/IPA/MetalFX/FPS claim.
- Mismatch flagged: root `.gitignore` lacks `platform/ios/build/`,
  `DerivedData/`, `xcuserdata/` (outside allowlist).
- Open: `aarch64-apple-ios` link, codesign, install, resume, touch, thermal/FPS.
