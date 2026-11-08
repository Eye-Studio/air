# Fresh Optical Graph Integration

## User Bug Remains Open

The rotated screenshot shows separated copies of spheres AND shaded ground.
The ordinary `proScreenDofColor` in `shaders/webgpu/ray-finish-entry.js` uses
three shifted samples for Multiply, one for Noise and sixteen for Smooth, plus
a sharp center. This source diagnosis explains the clone-like artifacts; the
exact screenshot settings have not been recovered. Do not attribute it to
camera roll/history without evidence. The public runtime is still `89c527150`.

No ordinary renderer hook, default change or deployment is included here.

## Implementation

- `engine/render/optical-live-plan.mjs`: immutable exact view tiling and nominal
  payload admission before compilation/allocation. Separate storage roles align
  independently; demand texture and all in-flight packets are included.
- `rhi/webgpu-optical-camera-graph.mjs`: optional fixed-size, single-view graph.
  Fresh sampled full-mesh visibility -> Direct/Specular/Glossy -> central guide
  -> normal -> reactive support -> submitted temporal owner -> display.
  Sample primary textures are reused for central tracing only AFTER all sampled
  shading has consumed them. No late pinhole character overlay is allowed.
- `shaders/webgpu/optical-static-correspondence.mjs`: exact nine-position-word
  identity after previous/current index and range validation removes false
  static character microvelocity. It does not suppress camera motion or claim
  material/light/visibility stability. Signed-zero differences remain different.
- One pending unsubmitted ticket, immutable fenced frame slots, submit-only
  guide-history flip, alias rejection including child-owned buffers, compiler
  cancellation, quarantine on failed fences and release on actual device loss.

Off before preparation allocates nothing. Off after allocation permanently
disposes this graph; reenable/resize requires a new graph after disposal/fence.
This is NOT ordinary renderer toggle/resize integration.

## Reproducible Evidence

`docs/evidence/optical-live-graph-20261108` contains 172 authenticated GPU
artifacts and 48 scoped source snapshots (47,777,192 raw artifact bytes).
GPU capture preceded two lifecycle-only fixes (owned-buffer alias rejection and
device-loss cleanup); those final fixes have mock coverage, not another actual
device-loss GPU run. Generated shader captures are unchanged by those fixes.

`tools/optical-live-graph-gpu.mjs <absolute Dawn module> <fresh output directory>`
executes 74 fresh frames at 96x64 with the actual 94,800-triangle character,
three spheres and one floor. No retained HDR input. It uses a controlled dry
point-lit scene, not the complete Lab or Earth. Captures include real pose and
sphere changes, camera translation/orbit and a focus-distance epoch change.

`node tools/verify-optical-live-readbacks.mjs <absolute raw GPU output>` checks
capture pins, all captured count/alpha/RGB payloads and an independent F64 mean
reconstructed from the actual fresh physical samples. Archive tests authenticate
all artifacts and sources and independently repeat static mean and reset checks.

Results:

- Static guide bytes identical, motion exactly zero, reactive mask empty after
  cold start. Frame64 has count63: frame1 seeds full reactivity and frame2 must
  reject it. The mean is frames2..64, not a misleading 64-sample claim.
- Maximum F32-vs-F64 mean error: `0.000004041762579731767`.
- Actual change frames65/67/69/71/73 reset every pixel to fresh count1. This
  wide-aperture small-view case therefore proves correctness, NOT selective
  dynamic reuse or motion quality.
- No validation/uncaptured GPU errors. Nominal budget7,628,576 bytes;
  ready payload7,628,480 (temporal packet slots allocate on demand). Disposal0.
- Whole-graph GPU timestamp median4.9152ms, p955.701632ms over66 frames after
  eight excluded startup frames. These are 96x64 compute timings, exclude
  presentation/readback and ARE NOT game FPS or performance admission.
- 28 focused planner/static-adapter/lifecycle tests plus3 archive tests pass.
- Full Node suite:4886pass/38skip/0fail, exit0. Web production build and pass
  assembly succeed. Offline `cargo check --bin gl-native` succeeds with existing
  warnings; this does NOT export/execute the new optional graph on native.

The six-panel preview is actual GPU readback: frames4/16/64 then65/69/73.
It shows accumulation and fresh noisy resets, not final approved moving bokeh.

## Remaining Gates

Nominal view storage is228 bytes/pixel including temporal history, plus aligned
continuation records, demand, tiles and in-flight packets. Borrowed scene assets
and driver overhead are excluded. Default128MiB admission rejects large views
rather than silently reducing resolution. This storage/work policy is not yet
suitable for ordinary full-resolution activation.

Need ordinary scene producer/snapshot wiring, complete world/Sun/line-light
change inventory, hidden/subpixel visibility support, image acceptance while
moving, reduced storage/work and representative whole-frame cost. Glass, water,
clouds, indirect light, native GPU execution and XR acceptance remain open.
The old unused transport-center pipeline still compiles; that is an explicit
cleanup opportunity, not a reason to claim all shader work is minimal.

Do not increase whole-scene samples, activate the graph or deploy on the basis
of this tiny correctness fixture. The screenshot bug and full project goal
remain open.
