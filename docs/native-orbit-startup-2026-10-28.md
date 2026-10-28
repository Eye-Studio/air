# Native Orbit startup observation

## Executed Scope

Windowed gl-native, DX12 / NVIDIA GeForce RTX 3060 Ti, 1280x800 surface,
640x400 internal render, AIR_FRAME_PROFILE=1. Workbranch source3c5f0c3e
plus the existing parked cooperative-sky experiments in the working tree.
Those experiments are generated but not installed into the ordinary graph.
This is NOT an isolated clean-release comparison.

The coordinator incorrectly launched a direct `cargo build` artifact without
native-jolt. The UI explicitly reported Jolt missing; no astronaut gameplay
acceptance is possible from this run. Use `native/tools/run-native.ps1` for
the actual game: it initializes CMake/libclang and enables native-jolt by
default. Direct featureless cargo checks remain valid portability/build checks,
not a substitute for testing the real game.

## Observations

- Ordinary Orbit menu action started WorldDry warmup at13:40:51Z.
- Textures5.97s, primary trace10.35s.
- directPrepare132.672s, directLighting24.296s,
  directSolarVisibility15.830s, directSolarLighting16.607s,
  directCompose0.050s, atmosphere66.981s, output0.200s.
- Base ready13:45:24Z: approximately273s after scene selection. This is an
  unacceptable startup observation, NOT a one-second shader result.
- Optional glassPrepare113.355s, glassExpand11.675s; glassLighting was still
  compiling when the observation was recorded. Keep the same live process;
  a working UI and base-ready message do not prove optional completion.
- Base-only screenshot showed a uniform grey tube surface with dotted ribs,
  while glass was pending. Do not accept final glass/planet appearance from it.
- Early120frame profile windows report GPU trace~0.36ms/direct~0.99ms and
  CPU character~5.8ms even in this no-Jolt build. Glass/specular/glossy groups
  were ZERO because unavailable. These are NOT full-feature FPS measurements
  or justification for declaring the scene efficient.

## Next Acceptance

Finish observing this SAME process without killing/restarting a live compiler.
Then validate a native-jolt build through the canonical launcher, actual
astronaut, downward planet view, glass and all-ready frame timing. Investigate
primary sky/atmosphere compilation with exact stage hashes and one bounded
candidate at a time; do not repeat rejected cooperative-sky variants or weaken
lighting merely to pass a startup gate. Full original goal remains open.

Raw current logs: `.air-agents/native-overview-app.{out,err}`;
live process at observation14952, window77990012. Revalidate both before input.

## Terminal Optional Observation And Jolt Successor

The SAME first process completed all requested optional stages: glass solar
150.961s, glass compose26.179s, specular prepare0.061s, expand10.637s,
lighting26.621s, solar148.641s, compose0.082s. Reflections published13:53:59Z,
approximately788s after the original menu action. No final-quality acceptance:
the image showed refracted Earth/space and the tube, but no astronaut because
of the explicitly featureless build.

After publication, repeated120frame DX12 windows at640x400 reported glass
~19.09ms and specular~1.68ms (trace~0.33ms/direct~0.92ms). HUD was~45FPS.
This is a concrete low-resolution glass cost, not a proof of100FPS or a
controlled cross-backend comparison. The process was in the foreground.

Independent Codex Singer read-only review identified the publication boundary:
`OptionalPasses::compile` in `native/src/gfx/pro_frame.rs` retains completed
Glass while awaiting Specular inside one Reflections result. Renderer attaches
that single result; target creation and encoding also require the pair. Merely
sending an early readiness message cannot display Glass. Recommended next slice:
separate Glass and Specular jobs/owners/targets, preserve serialized compilation,
Direct->Glass->Atmosphere output while Specular is pending, and retain published
Glass if Specular fails. Glossy/Indirect must still require Specular. Add an
explicit graph generation to reject stale successes AND failures, plus tests
for demand changes, history reset, target revision and menu draining. No worker
edits or GPU launches occurred; reviewed architecture is not implementation.

The first process hung after the menu's normal Exit; no compiler stage was
pending. It retained the executable lock and blocked the Jolt build's final
artifact replacement. After inspecting identity/state, the coordinator stopped
only that test process. Shutdown remains a defect, not a successful exit test.

Canonical Jolt launcher initially failed local libclang discovery. Reusing the
existing READ-ONLY primary checkout's libclang18.1.1 via explicit -LibClangPath
resolved discovery without downloading/changing the primary tree. Canonical
`run-native.ps1 -BuildOnly` then SUCCEEDED5.22s after the lock was released.
New sole app process16500/window80742682, logs
`.air-agents/native-overview-jolt-app.{out,err}`. Orbit selected; warmup live.
Do not claim the new astronaut/image/FPS gate from a successful build alone,
and do not restart the live successor on an observation timeout.
