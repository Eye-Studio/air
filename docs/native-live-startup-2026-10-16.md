# Native live startup and checklist timing

## Actual Windows Observation

Launched the existing rebuilt native/target/debug/gl-native.exe, SHA256
A2194C24791E9CA81ED06E9DE41EAC4E44CE357E570E0BD92DBA31ACF82A2F01,
through Computer Use. Returned native window657382, process-backed executable,
title Vulkan / NVIDIA GeForce RTX3060Ti / Planet. No browser window was used.
GROUND native menu rendered with its packaged background and scene entries;
glass entry remains explicitly unavailable. Selected Orbit through that menu.

The actual loading UI progressed0/22 ->7/22 at39s ->15/22 at141s ->16/22 at174s
->19/22 at228s,277s and349s. At349s glossyExpand had158s elapsed. There was no shown
compile error; window state/spinner remained responsive. This is a live pending
compilation observation, NOT a completed scene image, FPS result or deadlock.
Do not restart or close the still-compiling app solely because observation
times out. Reuse the existing native window after a fresh state capture.

`native/src/gfx/ray_init.rs::spawn_ray_warmup` returns a complete ProPipelines
only after `new_with_progress` finishes. That constructor resets all22 SOURCES
and compiles them serially. There is no initial scene/settings admission there.
Cold first-frame latency is therefore an actual unresolved architecture defect,
not evidence that the orbital numeric corrections failed to compile. Demand/
progressive pipeline publication needs resource/dispatch ownership changes,
not setting waiting entries to ready or disabling requested rendering quality.

## Timing Fix In Primary Source

The current binary removes per-pass elapsed time once status becomes ready.
`native/src/gfx/shader_progress.rs` now retains an optional finished Instant.
`ShaderStatus::elapsed()` returns a frozen duration for ready/error or an
advancing duration during compilation. Duplicate compiling/terminal updates
do not restart/extend the same attempt. Retry starts a new interval; waiting
and reset clear timing. `native/src/ui/mod.rs::draw_loading` shows elapsed for
all started rows with one decimal place, not only the currently compiling row.
Its vertical ScrollArea already exists and was preserved, not newly added.

`run-jolt-probe.ps1 -NativeTestFilter 'gfx::shader_progress::'` compiled the
actual native UI and passed3tests (172filtered). Tests cover fixed duration,
waiting, duplicate updates, failure, retry and cross-thread visibility.
Log `.air-agents/native-shader-timing-tests-20261016.log`.
Primary source blobs: shader_progress8c7f849e52ab116adeb7182e64dbaa1c1f79b032,
ui/mod901c9583773a12aea2d27181a9fc4e80abcd37e4. Both files include native WIP
outside the scoped browser branch; do not bulk-stage them to publish this note.

## Limits And Next Check

The timing change is source/test validated only. The already-running app uses
the earlier executable; it was NOT restarted to demonstrate this new UI while
its expensive compiler queue was live. Native files contain pre-existing WIP
and are not shipped as a partial native release. Next inspect the same app for
terminal compile state, real orbital image and frame time; then verify timing
in a deliberately rebuilt app without interrupting the current compilation.
Browser Computer Use still has its separate active-URL blocker. No safety
bypass, security-setting change, terminal UI input or browser alternate surface
was used for this independent native-product test. No website deployment.

Subsequent continuation: that window and process are now absent. No completed
orbital image was observed, no matching recent Windows crash event was found,
and the user was asked whether they closed it. The earlier live queue is a
historical observation, not proof the compiler is still running. See
`native-target-readiness-2026-10-16.md` for the next source/acceptance boundary.
