# Native Forest Scene Integration

## Runtime Route

The Windows menu now registers `GameSceneKind::Forest`. `PlanetScene::forest_spawn`
consumes the build-exported shared forest, not a native tree generator. Its
world origin is body center plus the shared F64 anchor. Player and collider
centers remain relative to that anchor. The 624 trunks populate the normal
native player/Jolt descriptor arrays, while `ActiveScene::to_gpu` excludes
their physics-only boxes from the fixed 32-box ray packet. Visual trees use the
one merged shared mesh. No house, water, ring or terrain packet is included.

`SceneActors::Forest` requests the astronaut and ordinary/free-camera route,
shared palette rigid upload and local fog. It does not load Earth day/night
photographs, detail/relief files, lab materials or the rocket plume. Ground
color comes from the shared export. Progress lists forest and localFog stages.
The generic rigid static-frame path subtracts F64 body-relative camera from
the anchor before converting its model matrix to F32. It uses no RocketFrame.
Only submitted transforms become history; reset/resizing rejects stale history.

`native/src/gfx/local_fog.rs` compiles the exact shared compose WGSL. The host
packs an immutable 128-byte uniform for each encode, normalizes camera bases
into the ellipsoid and subtracts large coordinates before F32 conversion.
Scratch output is separate from the sampled HDR input, then copied back.
The ordinary graph composes fog after rigid/astronaut metric MRTs and before
DOF/output. Atmosphere OFF suppresses it. Existing graph entrypoints wrap the
new optional-fog entrypoint with None, preserving other callers. Warmup and
scene replacement publish/clear the matching rigid, astronaut and fog owners.

The physical extinction integral and compose shader remain shared sources.
Native host frame packing and basic rigid illumination adapt the existing
browser contracts; they are not a claim that all host policy is generated from
one source. Scattering uses the existing constant incident-radiance approximation,
not shadowed volumetric or multiple scattering.

## Evidence

- Full default Rust library run: 196 pass, 31 explicitly ignored GPU tests, no failures; tests took 30.22s.
- Final native bin `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`: pass.
- Full Node run: 5,329 pass, 38 skipped, no failures, 116.45s.
- Real native Jolt forest test with `--features native-jolt`: pass, all624 trunks/one player, shared spawn,120 stationary support steps; .08s test after50.97s build.
- Actual isolated Vulkan local-fog test on NVIDIA GeForce RTX3060Ti: pass,1,141 pixels, alpha exact, maximum half-float error .00006103515625, zero validation errors.

The GPU test encodes fog then zero-extinction into the same encoder before
submission and resizes the owner's scratch for a second target before submit.
Both old and new target readbacks match the independent dense-core attenuation
formula. This qualifies immutable uniforms/resource lifetime and algebra, not
ordinary scene quality or frame rate. Guarded execution used a hidden6GiB job,
120s wall cap,4GiB free-memory floor,256MiB artifact cap; terminalexit0/.72s.
Receipt: `docs/evidence/native-local-fog-20261108/stdout.log`; stderr empty.
Shared generated WGSL SHA256:
`55f24869e476ae2127584f667f96ef9d2901900da12f33107fb6ba1afe075841`.

The initial unconfigured Jolt command failed because CMake was absent from
PATH. The existing process-scoped `native-toolchain.ps1` discovers installed
VS2022 CMake/headers. Its missing local libclang18.1.1 was recovered from the
Windows x64 PyPI wheel, SHA256
`4dd2d3b82fab35e2bf9ca717d7b63ac990a3519c7e312f19fa8e86dcc712f7fb`,
under ignored `.air-agents/toolchains`; no system PATH/security change. The
configured test then passed; do not present the first environment failure as
a physics defect or rerun it unchanged.

Historical post-optics receipts remain untouched. Their verifier reconstructs
the old host only by reversing exact added fog blocks and hash-pinned static
frame blocks; original source hashes/retained bytes and current shader equality
still pass. The final-output ordering assertion follows the new method name.

## Remaining Gates

No ordinary native forest window/image/control/FPS acceptance yet, nor physical
device or stereo integration. The new fog owner supports full-view mono only;
do not silently feed an XR subrectangle to it. Tree secondary visibility,
shadows, foliage LOD and light-occluded fog remain absent. The real native Jolt
test establishes membership/spawn/support, not a driven trunk-side collision
or exhaustive walk. Ground uses the shared base color, not the browser SVG's
fine pattern. No new production deployment or browser behavior change claimed.
All other platform/planet/water/optics/performance goal gates stay active.
