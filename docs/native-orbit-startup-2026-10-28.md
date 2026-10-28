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
