# Native Production Profile Check

## Build And Launch

The first offline release build with native-jolt completed successfully in
4m51s, using two Cargo/CMake jobs and the existing process-scoped toolchain.
The local optimized `native/target/release/gl-native.exe` is35,806,208 bytes,
SHA256 `7c7478babc798a2f5e4d6933bc3e7bae883a1deb85c4cdfa29c90158d64253e2`.
It is a local build artifact, not a packaged/signature/store release.

`native/tools/run-native.ps1` now accepts explicit
`-BuildProfile Dev|Release`; Dev remains the unchanged default. Release adds
`--release` to build/check/test. BuildOnly, CheckOnly and TestOnly still never
launch. Offline mode, default native-jolt and exact Cargo-reported executable
selection are preserved.

The initial ordinary release window correctly rejected missing assets beside
the standalone target executable. Release `AssetRoot` intentionally does not
search a developer checkout. Do not weaken that runtime/package rule. The
repository launcher now explicitly mounts its absolute repository resource root
when AIR_RESOURCE_ROOT is absent/empty, preserves any nonempty caller choice
(including invalid paths for fail-closed reporting), and restores the previous
process environment on success/error. The common toolchain save set includes
AIR_RESOURCE_ROOT. This does not package assets beside the executable; never
distribute the bare target executable and claim installation is ready.

The actual release smoke used the same explicit resource mount, normal window,
menu selection, Vulkan3060Ti, Jolt, default forest settings and profiling as
the previous dev session. Computer Use inspected the real image and HUD,
returned through M to the menu and closed normally (exit0,117.26s) within the
owned120s/6GiB/4GiB-free guard. No native process remains running. Screenshots
were viewed inline, not retained as files. No security settings changed.

## Observed Performance

1280x800 window, render640x400, full reflections ready, Ray solver, default
atmosphere/local fog ON, stationary astronaut. HUD showed approximately122FPS,
versus the previous dev observation near81FPS. These are selected displayed
observations, not a sustained cadence percentile or all-scene/platform gate.
AutoVsync and acquisition waits remain enabled.

The table uses medians of the production logger's120-frame **window medians**,
not raw per-frame medians. Only matching `warming=false`, reflections=true,
revision1 labels are compared. Dev has35 windows/4200 represented frames;
release has53 windows/6360 represented frames.

| CPU Category | Dev | Release |
| --- | --- | --- |
| Character preparation |5.3245ms |4.4820ms |
| Command encoding |5.5716ms |1.1268ms |
| Image acquisition |0.0783ms |1.8590ms |
| Queue submission |0.1904ms |0.1199ms |

The remaining acquisition wait means reduced CPU work need not translate
directly to proportional FPS. Do not sum category medians into a claimed frame
percentile. These uncontrolled sequential sessions demonstrate an important
build-profile effect, not a strict component-level causal attribution. Dev
already optimizes gl-native at level2; Release also changes dependency/debug/
validation policies. This does not prove which individual dependency caused
the difference. GPU scene/settings/shader sources were not simplified.

Cold/host-state-dependent shader preparation still showed multi-second stages
(e.g. directPrepare~4.92s); fast universal shader startup is NOT completed by
the frame-rate observation. The forest remains a low-poly prototype and native
menu/settings retain old egui styling. No web performance or deployment change
is claimed.

## Evidence And Checks

`docs/evidence/native-release-profile-20261108` retains the failed unmounted
resource log, successful release log and dev/release summaries. The dev source
log remains in the preceding native-window evidence. New
`native/tools/summarize-frame-profile.mjs` keeps exact labels separate, validates
all sample dimensions/values and explicitly reports window-median aggregates;
it never fabricates FPS or raw frame percentiles. Summary tests authenticate
the source logs and reproduce every field.

Actual PowerShell launcher tests mock Cargo and a harmless temporary script,
covering profile forwarding/defaults, all no-launch modes, invalid profiles,
conflicts, failure status, explicit/missing/empty resource roots and process
environment restoration. They do not execute real Cargo or the app. Focused
launcher/summary/shared-host checks15/15 pass; retained summary checks3/3 pass.
The separate real release build/window observations above provide execution
evidence, not those mocks.
The real launcher was also executed with BuildOnly/Release: success, cached
Cargo release build0.40s, no app launch. Final full Node suite:5,339 pass,
38 skipped,0 failures,118.00s. No Cargo/GPU execution overlapped the suite.

Repository launch: `pwsh -File native/tools/run-native.ps1 -BuildProfile Release`.
Use BuildOnly to prepare without opening the window. Reproduce statistics with
`node native/tools/summarize-frame-profile.mjs PROFILE_LOG`.
All original planet/water/optics/platform/store/XR/shared-source requirements
remain active. Next return to shared Earth performance and absent-feature
shader demand, rather than treating one stationary forest as the whole goal.
