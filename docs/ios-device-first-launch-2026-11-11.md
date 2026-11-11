# Native iPhone first launch — 2026-11-11

Local Mac integration over `codex/packed-light-shadow-release` at
`f3e9e26d95ea2452c5c20ccdef6aa2900490a1aa`; not pushed or a store release.
The user explicitly discarded the old 14-file browser diff before checkout.
No changes were made to the adjacent historical `ios/ball` project.

## Implementation

`platform/ios` contains an Objective-C executable, scene manifest, Xcode project
generator, Rust build phase and shared verified-asset staging. The iOS C ABI
installs the bundle root and a host window-attachment callback, then enters the
existing shared App loop. There is no second game, shader set or physics world.

Cargo adds staticlib. Jolt's iOS link kind explicitly bundles both C++ archives
inside it; other targets retain their existing link kind. This repaired actual
undefined JPC symbols from the first device executable link.

Initial launches exited before resumed: SDK/iOS27 requires UIScene. A single
GroundSceneDelegate stores UIWindowScene; Rust creates its winit window and the
host attaches it/apply scene bounds before GPU initialization. winit still owns
UIApplicationMain and receives original app notifications. No launch replay or
duplicate lifecycle forwarding was added. Apple reference:
https://developer.apple.com/documentation/uikit/transitioning-to-the-uikit-scene-based-life-cycle

## Actual evidence

- Xcode27.0 / iPhoneOS27 SDK / arm64 / native Jolt Debug build succeeds.
- Development signing team supplied externally; strict codesign verification
  passes. All16 bundle assets checked against manifest size and SHA256.
- Ground (`ru.eye-studio.ground`) installed on physical iPhone Air and
  iPhone14ProMax, both iOS27.0.1 with developer mode already enabled.
- Both show the native scene menu; logs confirm Metal/A19Pro and Metal/A16.
  Device screenshots were visually inspected.
- Air: user selected Lab. Actual astronaut, floor, light/shadows, touch sticks
  and increasing Jolt step count visible. Base and optional Reflections ready;
  no GPU validation or panic messages observed. Screenshot shows8.48s texture
  startup; shader row durations are compilation, not frame costs.
- 14 scoped Node tests pass (shared library/window/assets), Info.plist lint
  and git diff whitespace checks pass.

## Open limits

A16 menu does not prove scene rendering. Other scenes, background/resume,
touch gameplay correctness, thermal/memory and sustained FPS are unqualified.
The Air HUD displayed816FPS; this is not a presented-display FPS measurement.
Clipboard warns about unavailable X11; native menus/touch still work. Debug
diagnostics and unfinished app icon remain. Simulator build was stopped to
serialize shared outputs and prioritize devices; no simulator acceptance.
No public deployment, remote agent state, credentials or store metadata changed.

Commands/prerequisites: `platform/ios/README.md`.
