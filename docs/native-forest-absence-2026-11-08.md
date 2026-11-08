# Native Forest Without Orbital Transport

## Shared Capability And Admission

The old native graph treated every `world_geometry` profile as owning Glass,
even a forest with no ring and no water. Native now has one additional exact
capability profile, `forest`: world geometry retained, `orbitalGeometry:false`,
no primary water or line lighting. The same shared WGSL manifest performs
branch elision as the browser. All188 legacy exported WGSL files retain their
original paths, lengths and hashes (8,532,650B total). Orbit, Lab, Earth, Lake,
Rocket and Full profile selection/source remain unchanged.

`native/tools/assemble-shaders.mjs` exports a separate orbital capability table;
omitted old parameters mean true, malformed values reject. `native/build.rs`
admits/validates the fifth profile and validates all generated WGSL with Naga.
Rust metadata independently validates the capability against exported params.

`FrameState.orbital_geometry` is a CPU-only admission fact, never a new packed
uniform word. `apply_scene_settings` derives it from authored `PlanetScene.ring`,
not from the selected shader profile. Immutable `SceneRequirements` captures
it and every trace/transport/image owner validates it. Forest profile selection
also requires actual forest data, no ring, no lake and no line lights. Adding
a ring cannot silently reuse a forest absence bank.

One `ShaderProfile::primary_transmission()` predicate controls compilation,
progress rows and optional reflection demand:
`(world_geometry && orbital_geometry) || primary_water`. Specular, Glossy and
Indirect demand are unchanged. Existing target routing falls back from missing
Glass to Direct, including atmosphere inputs and reflections-off operation.
World geometry alone no longer forces a forest Glass owner. Earth-map/plume
suppression and forest mesh/palette/fog ownership remain independent.
This avoids the five runtime Glass pipeline stages and their targets/records;
their shared generated sources remain in the offline catalog for validation,
not as a second handwritten implementation. No other feature is disabled.

## Actual Vulkan Capture

The updated opt-in `native_forest_capture_gpu` executes the real authored
planet/624 trees, native Jolt settle, astronaut pose/shadow, Specular reflection,
local fog and output graph at640x400 on RTX3060Ti Vulkan. It asserts an actual
reflection owner with Specular present and Glass absent. AA/DOF remain disabled
only in this fixed-frame diagnostic, as in the original capture.

The guarded child exited0 after5.89s, no validation/uncaptured GPU errors.
Sixty complete graph encodes produced OFF/ON/OFF captures. All21 non-timestamp
binary frame/geometry/material/HDR/output/focus/character artifacts match the
previous actual WorldDry capture byte-for-byte, including all alpha channels.
This demonstrates image preservation while removing the unneeded owner, not
an FPS claim or universal no-regression statement.

Retained receipt: `docs/evidence/native-forest-absence-20261108/`.
Report SHA256: `e42db8e46356f8b331a4b72e7f509f663a98157b573d491e980b7e8d3d8ee880`.
The authenticated index reuses27 exact old artifacts by relative hash-verified
references, retaining only591,123B of new artifacts rather than another full
mesh/frame dump. It retains the actual executed trace/Direct/Specular/atmosphere/
output WGSL, source, raw timestamps, report and changed diagnostic files.
Four evidence tests authenticate every pin, regenerate executed shared shaders,
compare all21 old binaries and recompute GPU timing statistics.

The fog-on PNG was inspected: the astronaut and low-poly trees remain visible,
with progressively obscured distance. This is the existing technical forest
prototype, not final realistic tree art or complete tree secondary lighting.

## Validation And Limits

Final full Node suite:5,361 passed,38 opt-in skips,0 failures in117.38s.
The four capture evidence tests passed again after normalizing only host source
text EOLs for checkout portability; binary/WGSL/report hashes stay exact.
Initial full-suite failures were old catalog allowlists and historical host
snapshots. Expectations now include Forest and exact pinned reviewed reversals
retain old DOF/HLSL receipt hashes; no old GPU result is relabeled as new work.

Default Rust library tests:200 passed,0 failed,31 explicitly ignored. Native
Jolt test binary build passes offline in57.67s; actual GPU execution above
uses that binary, not the non-Jolt build. Independent bounded source review
found no actionable native admission/routing issues. Temporary assembler tests
prove legacy-byte identity and new trace/four transport/eight atomic exports.
Final offline `cargo check --bin gl-native` passes in15.95s with existing
warnings. All45 staged receipt artifacts, including sibling references, were
read back from the Git index and authenticated before committing. No active
Cargo/GPU/native app process is left by this checkpoint.

First GPU timestamp cohort is NONSTATIONARY: median14.430208ms, with late samples
falling to2.779136ms. Later fog-on median2.582528ms and return-off2.55232ms do
not establish a controlled speedup over the prior run, fog cost or display FPS.
No ordinary new Windows-window acceptance, Metal/DX12 runtime, browser visual
acceptance or new public deployment is claimed. Full goal gates remain open.

This deliberately activates absence only for native Forest. Other native
world profiles still retain legacy implicit orbital geometry; general authored
topology specialization for those scenes requires separate capability and
runtime acceptance, not blindly disabling Glass for all planets.
