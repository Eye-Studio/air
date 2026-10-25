# Native Shared Compute Primary Visibility

Continues native-scene-abi-2026-10-25.md. Full platform-parity-goal.md remains
active, including ordinary native staged rendering, actor/water/world/XR/rocket.

## Implementation

`rhi/webgpu-pro-pipelines.js::getProResourceContracts` returns detached JSON
from the existing browser scene/target layout, binding/view maps and pass-layout
tables. No constructor/dispatch behavior changed. The native assembler exports
ray-resource-contract.json from that actual getter in a GPU-free VM. Native
build watches the authored RHI source, never generated output.

`native/src/gfx/pro_trace.rs` is a reusable RHI pass, not a second trace formula.
It executes generated/ray-trace.wgsl::traceMain unchanged from the shared browser
builder. Group0 reuses create_scene_bind_group/create_scene_bind_group_layout
with COMPUTE visibility; legacy fragment still delegates with FRAGMENT. Terrain/
water header minimums and native packed scene ABI are retained. Target formats
come from the exported primary contract: metric hit0 RGBA32Float, hit1..3
RGBA16Float. Target ownership retains textures/views/bind group, dimensions
are immutable, and zero/oversize dimensions or out-of-bounds/overflow rectangles
reject. Dispatch uses the canonical8x8 workgroup and partial-group guards.

`ProTraceView` owns an immutable packed uniform buffer plus its bind group and
rectangle derived from the SAME ViewState. Encode no longer accepts unrelated
raw bind-group/rectangle arguments. Caller-side mutation cannot redirect a
captured view. Nonintegral rectangles, wrong compute Y sign, invalid coverage
indices and nonfinite packed words reject. Geometry/texture upload ordering
still belongs to the frame owner; this is not an immutable full-scene snapshot.
Capture currently allocates one buffer/bind group: no pooled native frame-owner
or per-frame performance acceptance is claimed before frontend integration.

## Projection Correction

The assembler previously stripped baseUv's Y flip from ALL exports. The first
actual trace dispatch failed against the independent upper/lower-sphere oracle:
pixel1,0 was sky instead of the expected upper sphere. Compute now preserves
the exact shared framebuffer-top-left WGSL, including its Y flip. Only the
existing legacy monolithic fragment export retains its prior substitution.
All compute and continuation exports are tested byte-for-byte against shared
builders, not a native-projected alternate shader.

Native ViewState now states ray_y_sign explicitly (+1 legacy/-1 compute), plus
coverage_sample_index0..4. write_uniforms packs those existing ABI slots;
ordinary legacy caller remains +1/0 and frozen first100-word tests still pass.
This does NOT fix every legacy/native free-camera basis: its existing negative
up convention must be reviewed at the real staged frontend boundary. Do not
silently feed legacy camera handedness into the new compute owner.

## Executed Evidence

`cargo run --offline --manifest-path native/Cargo.toml --bin pro-trace-probe
-- vulkan`, then `-- dx12`: both PASS on RTX3060Ti. Executes the actual reusable
pass with production native scene packers/binders and deterministic solid
textures; no fake trace/intersection/shading stub. Independent f64 analytic
ray/sphere oracle. Three-frame reuse includes translated scene/camera and
removing the central occluder. Mono13x9 and offset-x5 view in26x9 targets;
all five coverage indices, partial8x8 groups, poisoned untouched regions.

3510pixels/958geometry hits per backend: metric t/normals within0.0002,
half-float materials within0.001, exact reflectivity/roughness/emission/flags/ID
and zero fixture UV/padding; all four buffers finite.116 negative controls are
30 wrong-base-Y CPU-oracle checks,24 wrong-coverage-Y CPU-oracle checks,
60 corrupted-readback material/UV checks and2 actual omitted-trace dispatches.
Do not describe all116 as independently mutated GPU shaders. Source mutation
after view capture additionally verifies rectangle/uniform detachment.

Rust game tests6PASS. Full Node1342tests/1341PASS/1SKIP/0FAIL/10.68s with
AIR_WGSL_VALIDATOR selected; assembly/staged Naga and offline Cargo checks pass.
One initial source-pattern test expected literal FRAGMENT bindings and failed
after visibility was generalized. It now verifies the legacy FRAGMENT delegate,
compute caller, and unchanged header minimums instead of weakening that contract.

Cursor pro-resource-contract-export-20261025-v1-d9ba7386:214.78s/completed,
candidate fd8ae17c, three allowed files/no violations. Coordinator reviewed/
integrated and owns native execution/projection fixes. Codex Carver independent
review found three real gaps: separate rect/uniform ownership, incomplete
G-buffer/NaN checks and absent coverage-sign witness. All corrected as above;
source recheck found no remaining scoped findings. Reviewer did not rerun GPU;
coordinator did both backends. Worker closed, no paid retries.

## Remaining Gates

Ordinary native renderer still uses monolithic generated/ray.wgsl. The new
pass is executed by the offscreen probe, not yet the game's presented frame.
Next attach Direct's real tiled continuation targets/stages, then resolve/
reflections/atmosphere/output and accepted presentation lifecycle. Do not
restart ABI/Y/trace proof or substitute an unlit normal-debug scene as parity.
No shaded image, frame-time, native game visual, VR or Metal acceptance here.
No native window opened/restarted and no new server; HTTPS4173 preserved.

## Publication

Runtime027e17c4b310127f9fa0f8cc392dc00bf565eaac pushed to main and release
branch. Post-commit source audit clean/npm build passed. Actions40186252388:
build121147550266/deploy121147774731 SUCCESS. HTTPS exact revision/HTML/five
bundles/UI assets passed. Public built2026-10-25T10:48:41.746Z,
app.4b545be5e5.js1509670B; character8e2f5a5163/stylesbe87a848e6/landing assets
unchanged. Ordinary public Lab base passes READY, image inspected, Right/W
movement and Menu exit passed; no fresh errors. Same existing Chrome tab,
left public menu. HUD varied50..104FPS, not matched GPU/performance acceptance.
Browser execution path is unchanged apart from the detached metadata getter.

Actual native app build passed (not just check), without opening a window.
Unchanged subsequent Cargo check Fresh gl-native0.26s/no build-script execution.
Native new code is not yet the presented game frame; full parity remains open.
No new server/terminal window, original HTTPS4173/PID27048 retained. All workers
and GPU probes terminal. Documentation follow-up does not need another release.
