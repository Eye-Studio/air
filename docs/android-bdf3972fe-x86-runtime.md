# Android `bdf3972fe` Orbit runtime witness (2026-12-05)

Runtime-only QA on the retained coordinator APK (no rebuild in this worktree). Method
aligned with [android-88b97f15-runtime-2026-12-02.md](android-88b97f15-runtime-2026-12-02.md).

## Artifact (verified before install)

| Field | Value |
| --- | --- |
| Path | `D:/AirBmngSeamQA/ground-bdf3972fe-x86_64-debug.apk` |
| SHA-256 | `3E0634883D6F3C9E191E853544968E31A4A4C4B45226623B424D21D4073C145D` |
| Bytes | 101541026 |
| Package | `studio.eye.air` / `NativeActivity` |

Prior packaging receipt (not re-run here): `orbitDerivativesMode=auto`,
`png-only` orbit tree staged (`11379592` B); see
`D:/AirBmngSeamQA/android-bdf-x64-package-execute-5e24e4e5/android-bdf3972fe-x86-build.log`.

## Emulator (isolated)

- AVD: **Medium_Phone_API_36.1**, Android 16 / x86_64, **read-only**, `-no-snapshot`,
  `-no-window`, `-no-audio`, `-gpu host`, **2** cores / **2048** MiB
- Serial: **emulator-5578** only (no physical device)
- Temp/logs: `D:/AirBmngSeamQA/android-bdf-x64-emulator-smoke-5d0ba105/tmp` (+ scoped logs below)
- Owned instance stopped on exit (`adb emu kill`). In the first attempt the scripted tap
  missed Orbit; the coordinator entered Orbit later, and the wait expired during Glass
  compilation. That timeout does not establish a render failure.

## Observed runtime (successful pass)

- Install `-r`: success; cold launch to the GROUND menu, then a coordinator tap on Orbit.
  The successful run was not fully unattended.
- GPU: **Vulkan**, **Goldfish GFXStream** (host RTX 3060 Ti), surface **Rgba8Unorm 1080×2400**
- Orbit textures: packaged **PNG derivative** manifest hits for ground/night (no JPEG resize path)
- Shared Pro **world-dry-relief**: **Glass** and **Specular** optional ready; **0** matched engine
  panic / device-lost / validation lines in scoped Rust logcat
- **HOME** → launcher → hot return: same PID **2386**; detach/reattach lines seen in post-orbit logcat
- Frame capture retained (visual reference only):
  `D:/AirBmngSeamQA/android-bdf-x64-emulator-smoke-5d0ba105/android-bdf3972fe-orbit.png`,
  SHA-256 `b34618e0e7f77559ca5c2942c3d6b5de978d1fb5e816c4be5c7de61e6ec85176`

## Evidence files

| File | Role |
| --- | --- |
| `android-bdf-x64-emulator-smoke-5d0ba105/acceptance.json` | Structured receipt (`ok: true`) |
| `android-bdf-x64-emulator-smoke-5d0ba105/android-bdf3972fe-orbit.log` | Scoped `RustStdoutStderr` through Specular ready |
| `android-bdf-x64-emulator-smoke-5d0ba105/emulator.out.log` | Emulator ownership |

## Unchanged gates

Emulator x86_64 ≠ ARM GPU; not store / signing / `NativeMobileAccepted`; no HUD FPS claim;
physical phone, iPhone, OpenXR sustained visibility, and desktop parity gates remain open
(see [mobile-and-xr-readiness.md](mobile-and-xr-readiness.md)).
