# iOS Thin Host Main Port

Selective port onto pinned current main (`b36d5e55`) from verified research hosts
`8b2009a11` (thin iOS + shared staging) and `355e83811` (UIScene attach + Jolt
archive bundling), guided by `mobile-promotion-dependencies-2026-11-12.md`.
No Android renderer, Specular, PostDof, frame-gen, health, or shared-shader
imports. No blind cherry-pick of the research tree.

## Implemented paths

- `platform/ios/`: ObjC `main` + `GroundSceneDelegate`, Info.plist scene
  manifesto, checked-in `Ground.xcodeproj`, `build-rust.sh`, shared
  `stage-assets.mjs` (canonical build-root isolation, owned staging/backup
  rollback, confined cleanup), optional `generate-project.rb`, ABI header.
  Rust build phase uses `/bin/sh "${PROJECT_DIR}/build-rust.sh"` in both the
  checked-in project and generator (avoids exec-bit failure on 100644 clones).
  CLI remains `node platform/ios/stage-assets.mjs <platform/ios/build/...>`;
  still calls shared `stageNativeRuntimeAssets` only.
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
node --test --test-timeout=15000 tests/ios-native-host.test.mjs
```

Mac build (not run here): see `platform/ios/README.md`. Requires Xcode, Rust
iOS targets, CMake/libclang, external `DEVELOPMENT_TEAM`.

## Evidence / limits

- Local payload publication: `stageIosBuildAssets` rejects symlink/junction
  escapes and build-root aliases, stages into an owned temp dir, renames the
  prior `payload` aside before promotion, restores it if rename fails, and
  deletes only owned canonically confined staging/backup directories.
  Injected Node filesystem fixtures cover success, failing stage, failing
  promotion, and alias rejection (no OS symlink privilege required).
- `node --test --test-timeout=15000 tests/ios-native-host.test.mjs`: exit 0,
  8/8 PASS, duration_ms 64.8018 (source + injected FS fixtures; no native
  build). Asserts checked-in project and generator both use
  `/bin/sh "${PROJECT_DIR}/build-rust.sh"`.
- Remaining boundary: Xcode still dittos `platform/ios/build/<platform>/payload`
  into app Resources after this script; that copy/signing/device path is
  unchanged and unverified here. No accidental codesign, install, device, IPA,
  MetalFX, or FPS claim.
- Open runtime gates unchanged: link, codesign, install, resume, touch,
  thermal/FPS. No Mac/Xcode/runtime executed in this worker.
- On the integration branch, iOS enters the same Rust loop as desktop and
  Android via `run_event_loop(event_loop, None)`: mobile hosts do not use the
  desktop CLI scene override. This is a source contract, not an Xcode result.
