# Native scene capability profiles and orbital packing

## Implementation

`native/tools/assemble-shaders.mjs` exports three compute-only variants of the
same shared browser trace/Direct builders, alongside unchanged generic outputs:

| Profile | World geometry | Primary water | Line lights | Direct stride |
| --- | --- | --- | --- | --- |
| lab | no | no | yes | 16B |
| world-dry | yes | no | no | 16B |
| world-water | yes | yes | no | 816B |

The generic Full profile retains all three capabilities. No sampling, shading,
shadow, Beer or Fresnel formulas are replaced. Headlamp and sun are independent
of the line-light capability. A world containing lamps must use Full, not one
of the lamp-free variants. Water absence is explicit, never inferred from glass.

`ray-native-profiles.json/.rs` carries source paths, stages, stride and generated
capability tuples. Rust `shader_profile.rs` consumes those tuples, not a second
boolean table. Existing full catalog is retained. Build-time Naga validation
covers all18 new profile modules (three traces/fifteen stages) plus21 existing
staged modules. Export tests compare every source byte to shared builders and
verify the exact source index/default outputs; this alone is not GPU acceptance.

`ProTracePass::new_for_profile` and `ProDirectPass::new_for_profile` select
variants. Capture and encode reject incompatible world/lamp/water requirements.
Water-free capture/encode also requires an owner that cannot later enable water;
`SceneBuffers::upload_water` checks finite data and that capability before its
queue write, then tracks actual enable state. Default buffers/owners remain Full.
Low-level QA buffer access is not a public topology mutation interface.

Direct targets retain an `Arc` identity belonging to their creating pass.
Reject foreign targets before accessing cached tile parameters or recording
commands; dimension-only cache keys must never bridge16B/816B scratch contracts.
Geometry/primary contents and uploads still must remain consistent through
submission; the new admission checks are not a global frame snapshot or fence.

These variants are executable owners, not yet the ordinary native frontend's
selected frame graph. That frontend remains monolithic. No scene was removed
and no broad parity/fast-start/FPS gate is declared achieved.

## Real Native Orbital Bug

Planetary GPU witnesses initially failed: all117 flag values were zero instead
of any planetary hit. Investigation found native `write_uniforms` zeroed the
new orbital fields and wrote only coverage `.w`. The shared shader normalizes
that radial basis during ring intersections; a zero basis is invalid and on
this Vulkan fixture produced false foreground geometry before body selection.

`OrbitalCoordinates::from_body_relative` now matches `rhi/webgpu-uniforms.js`:
nonzero radial fallback, major-radius subtraction, axial offset, positive100m
rib phase,24 root iterations and3 nearby rib indices. The ordinary renderer
supplies the calculation from f64 camera/body coordinates BEFORE f32 rebasing;
probe fallback is only as precise as its already-packed inputs. Named shared
ABI offsets are unchanged. CPU tests cover the axis case, negative phase,
millimetre radial differences at Earth orbital radius and frozen first100words.
After correction both world profiles produced72 actual planetary-hit witnesses.

## Runtime Evidence

RTX3060Ti, ignored `native_direct_gpu`, using actual production packers and
owners. Baseline now traces separately with the generic trace owner and shades
with the canonical unsplit Direct compute oracle (not the specialized G-buffer).
All five omitted stages are detected, offset/partial tiles and poison checks
remain. Vulkan and explicit Windows SDK DXC both pass:

| Profile | Compared pixels | Maximum HDR half error | Water witnesses | Planet witnesses |
| --- | --- | --- | --- | --- |
| lab | 936 | 0 | 0 | 0 |
| world-dry | 936 | 0 | 0 | 72 |
| world-water | 1404 | 0 | 104 above /104 below | 72 |

Full Vulkan regression1404pixels also passed. Negative cases reject water enable
uploads, incompatible captured world/lamps and foreign Direct target ownership;
the last case checks unchanged cache, empty-encoder submission and restored
owner success. Default FXC Direct compatibility remains unaccepted, as recorded
in native-pro-direct-2026-10-25.md. The original trace probe was rerun Vulkan and
default DX12: each3510pixels958hits and116 controls PASS after orbital changes.

```powershell
$env:AIR_GPU_BACKEND='vulkan'
$env:AIR_SHADER_PROFILE='lab' # also world-dry/world-water/full
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_direct_gpu -- --ignored --nocapture
$env:AIR_GPU_BACKEND='dx12'
$env:AIR_DXC_DIRECTORY='C:/Program Files (x86)/Windows Kits/10/bin/10.0.26100.0/x64'
# Repeat the same test with each profile.
```

Observed Lab Vulkan stage host times168/700/181/72/27ms; DXC253/1189/295/107/49ms.
World-water DXC remains9.949/1.588/1.070/6.155/0.160s, so universal fast compile
gate FAILS. Full test durations include a very expensive generic unsplit oracle:
Vulkan Lab151.58s, dry7.73s, water24.39s, Full30.43s; DXC73.90/37.77/49.23s.
Do not present those as startup times or controlled cache/FPS comparisons.

## Build, Review And Delivery

Node1344tests1331PASS/13optional SKIP; Rust16PASS/two explicit GPU tests ignored;
all native bins check offline, ordinary native binary builds, assembly and web
build PASS. Added the already-resolved serde derive dependency used by existing
probe bins; initial all-bin check exposed its missing direct declaration.
A concurrent rebuild once hit Windows LNK1104 because the GPU test executable
was still running; after its terminal result, serialized checks/build passed.
Do not relink the same executable while a GPU acceptance process owns it.

Cursor export job native-scene-profile-export-20261025-v1-b7e575c9 completed
once in the correct isolated candidate (143.087s), two allowed files, no retry.
Coordinator reviewed/integrated and generated capability tuples. Codex
Ramanujan diagnosed the packing issue and reviewed host contracts; its target
ownership finding was fixed and reviewed closed. No remaining scoped findings.

No browser runtime source changed (clean-source audit); latest public runtime
remains0fbb0400. Native-only publication need not redeploy an identical website.
The stable4173 HTTPS server is preserved; no QA server or worker remains running.

## Actual Window Startup Follow-Up

Restored explicit1280x800 logical windowed startup in `native/src/main.rs`
instead of unconditional borderless fullscreen. Actual first launch exposed a
pre-existing startup failure: shared post WGSL expected velocity bindings6/7,
but native host stopped at5. It also allocated192B for the now208B PostUniforms.
That failed process terminated; it was not treated as a successful app launch.

Fixed resources rather than binding dummy textures: export the exact shared
`createTileVelocityWGSL`, create both max/neighbor pipelines, retain four
ceil(resolution/16) RGBA16F textures with frame targets and rebuild on resize.
Dispatch both ordered stages before post only when native motion blur is enabled.
Naga derives `post-abi.rs` size/member offsets/TILE_SIZE from shared post WGSL
and verifies the tile uniform layout agrees. Allocation, min bindings and CPU
packer consume those constants. Packer now writes full viewRect, projection sign
and actual previous FOV. Existing native RGBA8 color/history is NOT HDR parity;
camera/object motion correspondence and shutter-energy quality remain open.

`native_post_gpu` executed real production post/velocity factories on Vulkan and
default DX12: each780 known-color pixels across17x9 and resized33x19, real max
and neighbor dispatch, partial tiles and rejected old192B binding. This is not a
moving-silhouette/blur-quality/FPS acceptance. Run with AIR_GPU_BACKEND and the
same Cargo test command, replacing filter with native_post_gpu.

Cursor job native-post-tile-contract-20261025-v1-dde5d6d6 completed177.212s once,
two allowed files; coordinator reviewed/integrated, derived ABI and ran all GPU
acceptance. Actual native window/menu then opened on Vulkan/3060Ti with standard
window controls; screenshot confirmed windowed mode. PID11748 remains live while
the ordinary monolithic Planet shader compiles (observed176s, responsive UI).
Do not restart solely for this long compile; inspect the same process/window.
No ordinary native rendered-scene/FPS acceptance yet. This reinforces that
frontend staged integration, not more monolithic warmup, is the next priority.
Latest observation: same live window at462s in warmup; UI says ray compilation,
exact worker substage not logged at default warning level. Source checkpoint
aa3590f90093edf4056227a2b89387336245faf9 pushed main/release branch; web source
audit clean, so public runtime0fbb0400 is intentionally unchanged.
