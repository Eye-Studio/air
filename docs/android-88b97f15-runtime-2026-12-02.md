# Android `88b97f15a` Orbit runtime witness (2026-12-02)

Internal evidence only. Public mechanism copy for this revision is already on
`website/docs` at `88b97f15a`; this report does not change the public manual.

## Coordinator artifacts (read-only)

Evidence root: `D:\AirBmngSeamQA\`

| File | Role |
| --- | --- |
| `android-88b97f15-orbit.log` | x86_64 emulator Orbit session |
| `android-88b97f15-build.log` | x86_64 Gradle/APK checks |
| `android-88b97f15-arm64-build.log` | ARM64 offline packaging checks |
| `*-orbit.png` | Orbit frame capture (visual reference only) |

Local debug artifacts: `GROUND-88b97f15a-android-{x86_64,arm64}-debug.apk`.

## x86_64 emulator (runtime)

- APK SHA-256: `644338D2F0362099952880593A652C11A688E692EF8DE6410261F8142E02E3A7`
- AVD: API **36.1**, read-only image, **1080×2400**, Goldfish **GFXStream** (host RTX 3060 Ti)
- Route: menu → Orbit; astronaut and ring geometry visible; **Glass** and **Specular** reached ready
- **HOME** → launcher, **HOT** return: same process **PID 4495**; detach/reattach surface path logged (aligned with integrated surface-retention behavior)
- One HUD reading **12 FPS** — not a benchmark; no cold-cache, input, touch-look, or compositor FPS claim

## ARM64 packaging (no device)

- APK SHA-256: `7B9CEF9FFDC0BEB5109B7EEC386BFBE2B40486978539DA172193AA4D7ED82A7C`
- Gradle **debug**, minimum API **29**; `apksigner` **v2** and `zipalign -c -P 16 4` passed
- Both packaged ELF files (`libair_native.so`, `libc++_shared.so`) are AArch64 with **LOAD align 0x4000**; archive entries match the checked files by SHA-256
- **No** physical ARM64 install or on-device graphics witness in this batch

## Prior integration checks (coordinator, not re-run here)

Windows: **18** focused native CPU/Rust checks and **24** JS checks reported pass on this revision lineage.

## Next physical Android QA (preserve other gates)

1. Install `GROUND-88b97f15a-android-arm64-debug.apk` on a test phone; include a phone running with a 16 KiB kernel page size when available.
2. Cold launch → menu → Orbit; logcat for shader ready, Jolt, and any `device lost` / validation lines; screenshot orbit scene parity with emulator stills only as a coarse check.
3. **HOME/HOT** and configuration change (rotation if supported): same PID, detach/reattach without forced cold GPU reinit unless surface rejected.
4. Touch: camera mode, minimal look/move if wired — still not store acceptance.
5. Short thermal/meminfo sample after Specular ready; do **not** promote HUD FPS as product performance.

**Unchanged open gates:** iPhone/Xcode host, OpenXR sustained **VISIBLE** HMD, store metadata, publisher signing, PICO/SteamVR acceptance, desktop BMNG/Earth parity — see [mobile-and-xr-readiness.md](mobile-and-xr-readiness.md) and BMNG witness in [agent-status.md](agent-status.md).

**Limits:** emulator x86_64 ≠ ARM GPU; QA drive logs are internal; no deploy/commit in this worktree batch.
