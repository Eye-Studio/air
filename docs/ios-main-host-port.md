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
node --test --test-timeout=15000 tests/ios-native-host.test.mjs tests/native-library-host.test.mjs tests/native-runtime-assets-package.test.mjs tests/native-demo-package.test.mjs
```

Mac build (not run here): see `platform/ios/README.md`. Requires Xcode, Rust
iOS targets, CMake/libclang, external `DEVELOPMENT_TEAM`.

## Evidence / limits

- Shared-host contract tests adapted so desktop/`android_main` still require the
  same `run_event_loop` path, plus thin `air_ios_main` and
  `crate-type = ["rlib", "cdylib", "staticlib"]` without relaxing Android winit
  native-activity uniqueness.
- Root `.gitignore` now ignores only generated iOS outputs:
  `platform/ios/build/`, `platform/ios/DerivedData/`,
  `platform/ios/Ground.xcodeproj/xcuserdata/` (source `Ground.xcodeproj` /
  `xcshareddata` remain tracked).
- `node --test --test-timeout=15000` on the four suites above: exit 0, 22/22
  PASS, duration_ms 314.861 (source/package contracts only; no native build).
- No Mac/`aarch64-apple-ios` link, codesign, install, device, IPA, MetalFX, or
  FPS run in this worktree. Open runtime gates unchanged:
  link, codesign, install, resume, touch, thermal/FPS.
