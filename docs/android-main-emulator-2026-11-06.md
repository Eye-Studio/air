# Android Main Emulator Smoke Test

## Exact Environment And Artifact

Actual test of main b3cf0fe70, not the older isolated research APK. Built x86_64
from the same shared Rust App/Jolt/asset implementation using the pinned Gradle
host. Offline assemble succeeded1m57s,5tasks executed/29up-to-date. APK size
72106148bytes, SHA256
4b3c2401cb95853a434515431fea02a3eba328be9d3fc02f9d88df7cc0938031.
Structured receipt and five unmodified screenshots:
`docs/evidence/android-main-emulator-20261106/acceptance.json`.

Owned AVD Medium_Phone_API_36.1, Android16/x86_64, WHPX,2cores/2048MiB,
no-window/no-audio/no-snapshot,1080x2400. Renderer reports Vulkan/Goldfish
GFXStream (NVIDIA GeForce RTX3060Ti), Rgba8Unorm surface. This is NOT an ARM
phone, mobile GPU or standalone VR runtime. Physical ADB devices were absent;
all install/input commands targeted only owned emulator-5580.

## Actual Runtime Sequence

1. APK install -r succeeded. NativeActivity cold launch returned success;
   process5345 reached the menu. Initial screenshot preceded GPU initialization
   and was black; subsequent inspected menu screenshot proves actual output.
2. ADB tap selected Lab. Real packaged character/materials, floor and lighting/
   reflections rendered. All16listed shader stages became ready. Ready durations
   are startup/pipeline timings, not per-frame GPU costs.
3. Jolt HUD reached4135steps. HOME actually made the launcher the resumed
   activity; returning to the NativeActivity was HOT in the same process.
   The Lab and camera remained; Jolt HUD later read14053, not a new zero counter.
   GPU/surface initialization and shader readiness were observed again.
4. Touching the existing camera-mode UI button switched to Free, confirmed by
   the rendered label. This is a button test, NOT mobile movement/drag-look/
   gamepad input acceptance. Returning to menu also worked without process loss.
5. Debug run-as read the installed private asset manifest. Its exact SHA256
   965ae3d60d833d424444536164b1756e27ad74f8c237f40743a2ec8cff616676 matches
   the actual16file build package. No developer checkout path was available.

No matched Rust panic, render-error, shader-validation or lost-device line in
the app log. Do NOT call the whole Android log error-free: guest MESA reports
missing rendernode, HWUI format warnings occur, and the crash buffer contains
the emulator's Bluetooth service aborts before this game's launch, not the game.
Raw logs, meminfo and emulator ownership evidence remain under
`.air-agents/release-validation/android-main-emulator-20261106-v1/`;
the receipt records the app-log hash and warning counts.

## Performance And Remaining Failures

HUD snapshots read16FPS initially and26/27 after resume. These are not a paired
benchmark, optimization result, sustained target or physical-phone result.
This is not satisfactory production performance evidence. Android meminfo at
one point reports115289KiB PSS/149840KiB RSS/30253KiB swap PSS; host GPU memory
is not accounted, so these are not a phone's total graphics-memory budget.

Native menu remains the old design, not GROUND Figma parity. In portrait, the
shader checklist overlaps other UI and remains over the returned menu. Touch
locomotion/drag-look/jump, other scenes, repeated context loss, process death,
physical ARM64 execution, thermal/FPS, iPhone, XR and store gates remain open.
NativeMobileAccepted/publicationReady therefore remain false.

## Cleanup

Stopped only studio.eye.air in the owned emulator, then adb emu kill. Confirmed
owned emulator PID27388 gone and ADB device list empty. Since this test itself
started ADB from an absent daemon and no devices remained, stopped that daemon
too. No emulator/ADB/Gradle Java process remains from this check. No phone/Pico,
Windows app, Chrome tab, security setting or driver was changed.

No application/shader source changed in this validation milestone. Source was
already published on main; this documentation/image-only commit does not need
a web redeployment. Public runtime7f84e1b8 and Earth performance gates unchanged.
