# Native Window And Exact BVH Refit

## Ordinary Window Check

Built the current `gl-native` binary with native-jolt and the process-scoped
VS2022/libclang toolchain. Computer Use selected the unique returned native
window, not Chrome or other applications. It opened windowed1280x800 through
the normal menu. Selecting Forest loaded the astronaut, trees, planetary
surface and fog. The shader checklist completed, with optional reflections
appearing after the base scene. C visibly selected free camera; Tab opened
settings; Atmosphere OFF removed the planetary atmosphere and local fog.

Observed HUD snapshots were approximately76-81FPS, with render640x400. These
are selected displayed observations, not a frame-cadence distribution or proof
of the100FPS target. The first diagnostic session reached its explicit120s
owned-job limit; the guard closed it. This was not an application crash. The
attempt to restore Atmosphere happened after termination and was not confirmed.
The next fresh session started with Atmosphere ON, then returned via M to the
menu and closed normally with Alt-F4 (exit0,97.20s). No unrelated window or
process was closed. No security settings were changed.

Both sessions used Vulkan on NVIDIA RTX3060Ti with frame profiling enabled,
6GiB job memory limit,4GiB free-memory floor and120s wall cap. Actual retained
logs are in `docs/evidence/native-forest-window-20261108`. Computer Use images
were inspected inline; no native-window screenshot files are claimed retained.
The existing native menu/settings still use the old mixed-language egui layout,
not full Figma parity. Do not declare that requirement completed.

## Measured Category And Change

Ordinary logs reported character preparation around5.7ms and encoding around
5.5ms. The character category includes pose/skin, vertex uploads, lighting,
BVH refit and full shadow upload. Encoding includes host command/resource work;
it is not GPU time. These logs do not measure the refitter alone.

`native/src/character/bvh.rs` previously transformed each indexed triangle
corner independently:94,800 triangles imply284,400 matrix transforms. It now
transforms65,691 unique posed vertices once into reusable788,292-byte scratch,
then gathers exactly the same triangle records. F32 translation-first operation
order is unchanged. UV writes, public packet repair, node metadata, bounds,
full validation/upload, actual silhouette and presented motion history remain
unchanged. There is no decimation, cached pose or skipped refit. Scratch allocates
at construction and reuses capacity at stable pose size.

This is a native CPU-host optimization. It does not introduce a new shader or
replace the browser's existing host kernel; complete shared-host parity remains
part of the larger active goal.

## Verification

Two actual cooked-mesh Rust tests pass against a frozen old refitter. They
compare every F32 bit across idle/running poses, root orientation and F64 camera
rebasing, changed/unused vertices, signed zero, caller/public-packet mutations
and scratch reuse. The first fixture used an absent `walk` clip and failed;
the actual manifest names are idle/running/running2/etc. The corrected test uses
the existing running clip, not a synthesized substitute. Final tests2/2 pass.

The real Vulkan forest graph replay was rerun under the same guard, exit0 in
4.90s. `native/tools/compare-forest-captures.mjs` authenticated both reports and
all pinned files before byte-comparing all21 non-timestamp binary artifacts.
They match exactly: full12.13MB actor BVH, transforms, geometry, focus, material,
HDR output and mesh. After-report SHA256:
`4a3c9ab4e9b8fe9d61362a908f95d387866554954d5a775973275360d6ec2cb2`.
The compact after-report/comparison/stdout are retained instead of duplicating
unchanged50MiB raw data. The raw baseline remains independently tested.
Final full Node run:5,331 pass,38 skipped,0 failures,114.05s. Focused retained
window/refit and baseline image evidence tests2/2 pass. Native binary rebuild
with Jolt succeeds. No generation overlaps the Node suite.

Reproduce binary comparison with the tool's BEFORE_DIRECTORY AFTER_DIRECTORY
arguments. It requires successful matching640x400 captures and authenticates
their pins. The actual after raw directory remains in the local guarded job
output; the repository retains its report and identity witnesses.

After rebuilding the ordinary app, the image remained coherent and the HUD
still showed about81FPS. Character-category medians were around5.3ms in selected
windows, while encoding remained roughly5.5ms. These uncontrolled sessions do
not establish an attributable FPS gain or a standalone refit benchmark. Do not
report the4.33x transform-count reduction as a4.33x frame-speed improvement.

Current dev profile already optimizes gl-native at level2, but not every wgpu
dependency. Next compare the production release profile before attributing all
recording overhead to renderer architecture. Keep the ordinary CPU/GPU timing
boundary and settings explicit. Further upload/validation, skinning, resource
capture, scene detail/lighting and sustained frame-budget work remains open.
No browser runtime or production deployment changed.
