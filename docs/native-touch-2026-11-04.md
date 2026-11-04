# Shared Native Touch Intents - 2026-11-04

## Source Contract

- `native/src/touch.rs`: host-independent two-contact reducer and shared logical
  layout. Movement is [right, forward], radial20%deadzone, unit cap; look is a
  drained logical-point delta. Role is captured only at start. Invalid samples,
  cancellation and resize cannot leave stale intents.
- `native/src/input.rs`: winit device/contact identity maps to unique reducer
  IDs. UI-owned starts never become gameplay on move. Third gameplay contacts
  remain consumed until release. Menu/settings resets stop intents without
  transferring held gameplay fingers into egui. Focus loss retires sequences;
  host suspend replaces input state. Keyboard and touch release independently.
- `native/src/camera.rs`: existing common movement axes now drive free camera,
  preserving subunit analog speed and keyboard diagonal cap. Touch vertical and
  Space share ascent intent. Player motion still uses existing GamePlayer/Jolt.
- `native/src/lib.rs`: touch ownership is decided before egui synthetic-pointer
  handling using start position, Playing/settings state and actual UI layer.
  Captured sequences bypass egui. Look drains before simulation/end-frame.
- `native/src/ui/mod.rs`: noninteractive movement/look affordances, existing
  astronaut/free toggle, jump/up/down/settings controls. Shared layout keeps
  static pad circles inside admitted bounds in portrait and landscape. Loading
  has a menu button in both progress/error branches; settings has its own close
  control so an overlapping window cannot trap touchscreen-only users.

No platform-specific gameplay or shaders were copied. Touch activates for a
mobile host or observed touch capability, not a Vulkan/Metal backend identity.
An iOS host is still absent; portable input does not create one.

## Actual Evidence

Final Windows CPU `cargo test --lib touch`:23PASS/0FAIL/.01s; host lifecycle
tests2PASS. Pure tests cover concurrent roles/release, UI denial, third contacts,
ID wrap, focus reacquisition, resize geometry, invalid data, DPI conversion,
directional filtering, analog free speed/vertical and actual egui area hit test.
An initial added test was placed outside its module and failed compilation;
corrected before final acceptance. No failed run is counted as a pass.

Actual optimized Jolt APKs rebuilt for x86_64 and arm64-v8a, each final Gradle
build33s. Both debug signatures and16KiB ZIP alignment pass. Actual final APKs:

| ABI | Bytes | SHA-256 |
| --- | ---: | --- |
| x86_64 | 72138916 | 49ea837d5aed9556355612c61e328d31369f95e46b0a7eecbc321abb5af340f4 |
| arm64-v8a | 70835554 | e7eec44b68c04a322d6ffac4607f821d48bef278ddcbcc92eb27d6a5226a47c4 |

Final x86 APK installed on Android16 emulator/1080x2400/host Vulkan, process4426.
Inspected Lab, held movement pad, right-look drag, camera toggle/free mode,
ascent (HUD height0.77->1.15m), settings open and actual titlebar-close return.
Movement/look changed the scene without activating UI; Jolt advanced. Earlier
same-input candidate also demonstrated ascent0.78->2.46m; its screenshot is not
mislabelled as the final close-control package. Final images under
`docs/evidence/native-touch-2026-11-04/`.

Final full Node suite3312total/3257PASS/55skip/0FAIL,63711.3478ms, after all Cargo
builds completed. One bounded Codex specialist implemented reducer/input/camera
and reviewed coordinator UI/routing. Its loading escape and short-screen
geometry findings were fixed; live QA additionally fixed settings close access.
No paid Cursor retry; documented provider circuit breaker remains.

Emulator/app were stopped after QA. No browser runtime/WGSL/defaults/public
deployment or claimed FPS improvement. No native desktop window restart.

## Limits

ARM64 build is not ARM64 device execution. Touch multitouch was covered by pure
tests, not simultaneous injected real fingers. Landscape geometry has CPU tests,
not live orientation acceptance. Jump/descending controls exist but were not
separately visually accepted here. Loading escape is source/compile checked, not
a measured interrupt of a driver compile (already-running compile is not cancelled).
Full rocket touch controls, controller/VR, UI design/language parity, real-phone
thermal/FPS/all scenes, iOS and stores remain open. Earth GPU performance remains
the primary render gate, and the complete original goal remains active.
