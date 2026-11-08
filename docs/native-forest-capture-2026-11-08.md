# Actual Native Forest Capture

## What Executed

`native/src/gfx/forest_capture_gpu_tests.rs` replays the authored Forest through
real native Jolt, the normal astronaut pose/shadow owner, shared rigid upload,
WorldDry Pro graph/reflection pipelines, local fog and graph output. It uses
the actual spherical planet, not a substitute plane. No Earth maps, terrain
tiles, lake, ring or rocket plume enter this scene. All624 trunk colliders are
retained; the ray box packet has0 boxes.

The camera follows the settled astronaut. AA and DOF are explicitly disabled
for a sharp comparison; other scene defaults remain. Captures use the same
fixed time, geometry, pose and uncommitted motion history for fog OFF/ON/OFF.
Rigid and character history commit after all captures. This is a production
graph replay, not an ordinary window or post/display/temporal chain test.

Initial320x200 Vulkan capture completed in13.18s, with10.81s compilation and
preparation. Actual images showed the shared low-poly forest and astronaut;
fog reduced distant visibility. Subsequent640x400 runs added real GPU queries.
These runs have different test instrumentation and host state: do not infer
driver-cache guarantees or a general startup improvement from their wall times.

## Retained Result

`docs/evidence/native-forest-capture-20261108` retains the final640x400 capture,
all three raw HDR/metric/material/scene/focus images, diagnostic PNGs, shared
mesh/authoring, actor shadow data, view uniforms, selected shader sources and
raw timestamps. Report SHA256:
`54e803a837eb160bf0f2f7c7cf6c9b2a34e49c0d41d38786d897d05008803c5c`.

Actual Vulkan adapter: NVIDIA GeForce RTX3060Ti. Execution passed with zero
uncaptured/validation errors. Final run4.83s inside hidden6GiB/120s job, with
4GiB free-memory and256MiB output guards. Compilation/preparation1.225s.
No security/driver settings changed. Each image contains86,074 tree pixels,
4,591 astronaut pixels and150,534 planet pixels, with241,199 metric hits.
All256,000 pixels change radiance with fog, while alpha, geometry and material
stay identical. The final fog-OFF raw HDR exactly equals the first OFF image.

PNG transfer is a diagnostic Reinhard/power curve, not the game's exposure/
tone-mapping UI. This demonstrates the actual graph image, not full display
parity or realistic foliage quality. The low-poly trees remain a prototype.

## Timing Scope And Nonstationarity

Exactly60 graph encodes:4 warmup +16 measured frames for each OFF/ON/OFF case.
Each block records two encoder timestamps around surface rebasing and complete
graph execution, including rigid/character, optional fog and output. Readback,
uploads, CPU simulation/encoding, compilation, post and display are excluded.

| Condition | GPU median | GPU P95 | Range |
| --- | --- | --- | --- |
| First OFF |14.033ms |18.870ms |13.489-18.870ms |
| ON |2.963ms |3.424ms |2.954-3.424ms |
| Return OFF |2.924ms |2.931ms |2.917-2.931ms |

The first baseline is clearly nonstationary relative to the return baseline.
The same problem appeared in the preceding two-case run. Do not call this a
successful stationary A/B/A performance gate, report a speedup from enabling
fog, or claim its cost is precisely the difference of medians. Later blocks
show selected graph execution around3ms at this resolution on this device;
they do not establish whole-application FPS, high-resolution/mobile performance
or sustained clocks. No GPU-frequency cause was directly measured.

## Independent Checks And Next Gates

`tests/native-forest-capture-evidence.test.mjs` authenticates the report and
every pinned artifact, compares actual mesh/authoring to the current shared
factory and fog/rigid WGSL to their factories, recomputes pixel membership,
checks exact alpha/geometry and OFF-return identity, and relates all PNG pixels
to the retained HDR (one-byte tolerance for Rust F32 transfer). It independently
integrates fog on400 metric-depth rays using the JS physical volume model.
Raw query differences independently reproduce all16 samples and statistics
per condition; no CPU-wall-to-GPU substitution is allowed. Focused receipt/
historical-post checks7/7 pass. Historical post receipts remain unchanged;
their verifier allows only the exact new test module registration.
Final full Node run:5,330 pass,38 skipped,0 failures,119.78s. No Cargo generation
overlapped it. Feature-enabled Rust test binary builds successfully; the new
capture is opt-in/ignored in ordinary CPU test runs.

Build with process-scoped `native-toolchain.ps1`, native-jolt, then select the
ignored `gfx::pro_frame::forest_capture_gpu_tests::native_forest_capture_gpu`
test using `AIR_GPU_BACKEND=vulkan` and a fresh absolute
`AIR_FOREST_CAPTURE_OUT`. Execute only under the existing owned-job limits.
The first two diagnostic output folders are unpromoted, not alternative goldens.

Remaining: ordinary Windows window/input/free-camera/FPS and post-chain
acceptance, tree secondary visibility/shadows, realistic foliage/LOD, fog light
occlusion and XR per-eye support. No web runtime or production deploy changed.
The complete platform/planet/water/optics/performance goal remains active.
