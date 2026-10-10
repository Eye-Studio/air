# Air Feature And Implementation Map

Full character surfaces: docs/character-full-surface-2026-10-11.md.
ray-character.js detailed BVH closest payload + exact original material helper;
webgpu-scene-buffers.js explicit boolean full-surface sentinel rejects ambiguity.
Actual3GPU atlas views/384full-triangle oracle rays exact; host1101PASS/3skip.
Default game/native GPU/M4/actual GPU producer materials/PRESENTED/FPS OPEN.

GPU geometry -> full BVH: docs/character-geometry-refit-2026-10-11.md.
Geometry owner prepareRefit authenticates live encoder and copies support model
into each96B uniform; optional refit shader consumes20N directly, sixth storage
admission,20B pending/count/error plus final exact-count gate.12GPUcases PASS,
94,800triangles/two shared point-ray masks/3poses/recovery exact;8failures reject.
Host1094PASS/3skip. Game/ray prefix/exposure/history/M4/FPS/cache eviction OPEN.

GPU pose to real character raster: docs/character-geometry-raster-2026-10-11.md.
rhi/character-geometry-pass.mjs + character-pass.js optional adapter authenticates
same device/encoder/metadata and copies current/prior GPU model into each draw;
character-geometry-consumers.wgsl gates actual drawIndexedIndirect after admission.
Prior support checked by NEW binding8 (EIGHTstorage). Actual three65,691vertex
material views contours exact/depth exact/velocity<=.03125px;3bad draws0pixels.
Host1079PASS/3skip. Game loop/full BVH/ray prefix/exposure/history/native/M4/FPS open.

Optional GPU geometry consumer packing: docs/character-geometry-browser-2026-10-11.md
and docs/character-gpu-geometry-pack-2026-10-11.md. Owned metadata/32Buniform and
shared WGSL produce modelspace raster48B/full refit20N from real pose/support GPU
buffers. Actual browser5positive/6rejection cases PASS, full65,691 source UV and
idle/run/jump verified; strict failed seed/epoch/processed admission required.
NOT gameplay draw/BVH/history/exposure/native/M4/FPS acceptance; full1064PASS/3skip.

Actual browser GPU pose owner: docs/character-pose-browser-2026-10-11.md.
qa/character-pose-owner.html/.mjs uses real optional RHI and shared kernels,
independent CPU full-mesh idle/run/jump oracle, explicit stale/final omission.
All browser cases PASS/no new GPU errors/zero ownership after disposal.
Static residency bounded and growth fields atomic; host1056PASS/3skip.
Game consumer/PRESENTED graph and matched performance remain OPEN.

Actual GPU pose producer chain: docs/character-pose-chain-2026-10-10.md.
Native numerical probe directly links skin-output/support-input, one encoder,
eight epoch17 positive cases PASS; stale epoch16 seeded pose + missing skin now
rejects, diagnostic failed-status/zero outputs PASS exact. Selected optional
RHI owner13 mocks + retirement owner13 mocks PASS; no game/default/FPS claim.
Private epochs/failure seed and fenced resource ownership are implemented;
actual browser owner and complete consumer/PRESENTED admission remain OPEN.
See docs/character-pose-pass-2026-10-10.md and gpu-buffer-retirement-2026-10-10.md.

Full-mesh GPU support: docs/character-gpu-support-2026-10-10.md (selected only).
gpu-support-packet128B + character-support.wgsl partial/final workgroup64:
full projected foot-min/up-only transform and fixed-head7cm normal mount.
Actual37GPUcases PASS +3negative FAIL; shader reserved-name/overflow witnesses
fixed locally. Consumer/exposure/reflection/history ports documented, integration
and FPS/M4/reuse open. Packer owns params; admission must inspect final status.

Corrected optional GPU character core: docs/character-skinning-probe-2026-10-10.md.
engine/character/gpu-skinning-packet.mjs + shaders/compute/character-skinning.wgsl:
ceil-f32 active set/scaled normal/private bounds reject invalid bones/arithmetic.
Actual Vulkan five tiny + full65,691-vertex idle/run/jump PASS(max7.16e-7), bad
threshold negative control FAIL;9 focused host tests PASS. Not gameplay enabled,
not FPS/M4/native parity; full GPU pose consumers/reuse and timing remain open.

Consumed direct-base candidate: docs/direct-base-consumed-stores-2026-10-10.md.
Private nonwater48 semantic bytes/waterfull160B, ABI816 unchanged. Actual GPU
ownership/reuse positive+3negatives and paired shaded/status/medium240000RGBpixels
exact. Grouped9.31->9.24ms is tiny/unconfirmed, meaningful FPS/M4/production open.

Live direct-light stage diagnosis: docs/direct-live-stage-audit-2026-10-10.md.
Shared parameterized UI and idle-only RHI override preserve all commands/quality;
focused14/full992PASS(oneGPUskip), loaded e5a9/644b, all groups/errors pass.
Live grouped/split/return9.44/9.18/9.31ms; prepare1.57/light2.49/compose0.39ms.
Not frozen-image/M4 or quality fix. Box distance-only idea unimplemented.

Retained character pose staging: docs/character-pose-staging-reuse-2026-10-10.md.
Private f4e7bc13, full987/oneGPUskip; loaded8bada/644b, all groups ready/errors[].
Ordinary Lake jump/stereo/free-return checked; GPU/CPU/GPU CPU6.30/9.25/6.30ms.
Not a measured cache speedup, M4/native/all-scene or GPU-default acceptance.

Inactive glass marker stores (private candidate):
`docs/glass-marker-stores-2026-10-10.md`; shared continuation builder preserves
active full-base optics, inactive writes only isGlass; ABI unchanged. Actual
poison/reuse GPU positive and omit-marker negative pass, full978/one GPUskip.
Fixed night GPU8.65 -> 7.93-8.03ms, glass1.11 ->0.39ms,270000RGB exact.
Paired active orbit-near270000RGB exact/GPU6.68->6.16ms; that scoped image
gate accepted, broader optics/M4/native remain open; not deployed.

Exact sky visibility/live atmosphere QA: docs/sky-boolean-visibility-2026-10-10.md.
Same biased rays/optics, full973/v2 GPU32/native inferred pipeline/source review,
actual same-device switches/errors empty. Night270000 RGB exact/GPU8.65ms
UNCHANGED. Not performance/M4/public completion. Next inactive glass bandwidth
candidate requires new poison/reuse GPU fixtures, not more visibility tweaks.

Deterministic atmosphere horizon QA: docs/atmosphere-horizon-qa-2026-10-10.md.
Local water-frame camera/solar elevation, four focused/full972/build and
independent source review PASS. Fixed night startup/errors/GPU8.65ms recorded;
costly5-8ms reproduction still open, no speedup claimed.
Explicit atmosphere timer excludes sky work inside lighting/reflections.

Private gravity boolean candidate: docs/gravity-boolean-occlusion-2026-10-10.md.
Exact root/terrain ownership,75 GPU records/negative/focused7/full968/build,
native inferred atmosphere pipeline and source review PASS. Fixed daylight Lake
GPU10.09ms UNCHANGED,270000 RGB channels exact. Not costly night/FPS acceptance.

Selected character vertex snapshots: docs/character-vertex-snapshots-2026-10-10.md.
Selected retained host GPU pose staging: docs/character-pose-staging-reuse-2026-10-10.md.
Pass-owned copy buffer reuse behind submit guards; exact upload snapshot tests,
no shader/mesh change. Existing GPU refit ordinary local mode comparison passed;
new staging runtime, all-scene/M4 and default enable remain open.
Producer-token invalidation and encoder-local pooled uploads preserve full pose,
UV/history and independent eye uniforms. Focused2/full961/build/source review
PASS; actual full Lake/stereo preview/free-return errors[] checked. Dark shore/
water outlines and matched A/B open; not GPU skinning/FPS/M4 delivery.

Current public50c371942f0d8388b8bc0a82b85b345235d59d0d adds direct prepare
owned stores, scoped reflection helper declarations, opt-in stage diagnostics
and real Lake QA seeding to the guarded full-mesh CPU release361804b. Actions
38044448795 and independent HTTPS revision/HTML/bundles verified; actual public
GPU full-group ordinary Lake startup and front/above/lower exterior verified,
available errors empty. Public front GPU13.11/CPU9.30ms; noisy/banded water
remains. Not100Hz/M4/native/all-scene. Source/contracts/tests/evidence/limits:
docs/direct-prepare-owned-stores-2026-10-10.md. No experimental GPU refit or
physics/native changes; guard-free155ac6e never published.

Full-mesh CPU refit: docs/character-cpu-refit-fused-2026-10-10.md. Direct padded
leaf publication plus internal-only reverse reduction, frozen packet oracle,
full authored idle/run/jump byte identity and actual paired browser CPU timing.
Preserve owned topology in main; no lower triangle/sample quality or FPS claim.


Stereo visor framebuffer isolation: rhi/character-pass.js offsets117/118,
shaders/webgpu/character.js characterReflectionFramebufferUv,
tests/character-reflection-viewport.test.mjs and vertex-staging test;
docs/character-reflection-viewport.md. tools/validate-character-shader.mjs
checks actual assembled surface with Naga/SPIR-V and a negative control.
Ordinary Lab full-group stereo no neighboring astronaut; mono low-angle accepted.
This preserves the existing approximation, not real reflected-hit transport.

Live material panel/QA handedness and per-eye lamps: env/browser/app.js,
engine/character/math.js, tests/character-material-qa-{camera,panel}.test.mjs,
tests/character-view-lighting.test.mjs, docs/character-material-live-qa.md.
Old QA basis mirrored ordinary cameras; camera candidate fixes det+1 and real
front placement. Do not compare old/new fixture GPU times as speedup. Native
lamp packing already rebases correctly. Fixed QA front runtime has black visor,
outward normals/errors[]; ordinary/lake low-angle acceptance remains open.

Specular color-only lighting: shaders/webgpu/ray-specular-transport-builder.js,
tests/specular-color-store.test.mjs, docs/specular-color-store-2026-10-10.md.
Actual247Vulkan controls/21tiles plus negative control. Lab QA now seeded through
engine/scene-lab-room.js and fixed shader time in env/browser/app.js; four
tests/lab-qa-reproducibility.test.mjs tests. Seeded same-tab runtime group4.78
->2.75ms/GPU17.76->15.73ms,30340sampled RGB values exact/errors[]; earlier
unseeded glass/direct/specular timing differences are not controlled speedups.
Front material diagnostics: tests/character-material-qa-camera.test.mjs checks
front camera selection for albedo/mask/normal; not rendered visor acceptance.

Direct color-only lighting stores: shaders/webgpu/ray-direct-transport-builder.js,
tests/direct-color-store.test.mjs, docs/direct-color-store-2026-10-10.md.
Actual216Vulkan controls/18tiles and deliberately broken lighting rejected;
matched lab GPU20.64->17.89-17.96ms, direct8.06-8.13->5.77ms, same image/settings.
Published3c71ad2; later audit found random-sphere timing confound (see above).
Prepare-clear optimization deferred.

Glass base-only scratch stores: shaders/webgpu/ray-glass-transport-builder.js,
tests/glass-base-store.test.mjs, docs/glass-base-store-2026-10-10.md.
Producer ownership and ordered full-parent overwrite invariant; actual Vulkan
370cases/24tiles plus executed stale-parent negative control. Local lab glass
6.36->2.29ms and GPU24.31->20.64ms, quality settings unchanged. Overall M4/
100FPS and glass-over-water scene gates still open.

GPU pass budgets: docs/gpu-pass-profiling-2026-10-10.md; rhi/webgpu.js,
env/browser/presenter.js, rhi/webgpu-glass-transport.js. Opt-in real-pass
async timestamps, bounded query/ring capacity, no default instrumentation.
Six focused tests/801 release tests/build pass. Actual lab GPU24.31ms:
direct8.13/glass6.36/specular4.78/glossy4.52. No errors, real rear suit image.
Next inspect unnecessary continuation zero stores; not an FPS improvement.

Browser character exterior/initial CPU cost: rhi/character-pass.js,
engine/character/skinning.mjs; docs/character-public-fix-2026-10-10.md.
795tests plus actual night candidate startup/image; M4/full-scene performance
remains open. Native winding, UVs, real silhouettes and AA are unchanged.

Repository-relative routing map, updated 2026-10-02. Not a declaration of full
parity: main contains WIP and isolated candidates require reviewed integration.
Recheck current sources and evidence when resuming a feature.

| Feature | Implementation / Method | Evidence / Boundary |
| --- | --- | --- |
| Engine layers | Renderer/video settings; gameplay/Jolt; world/geography/bodies; authored game/scenes/assets; separate host/RHI adapters | `docs/engine-layer-contract.md`; target boundaries, migration not complete |
| Geographic terrain mesh | Numeric Terrarium decode, half-pixel sampling, height-anchored f64 curved local grid and triangle-height queries | `docs/terrain-mesh-foundation.md`; 24 mesh/cooker/regional tests, real offline cook; no game/GPU/native wiring |
| Terrain runtime consumer | Bounded cooked-grid load, exact height/normal, f64 frame transforms, XZ DDA ray/triangle traversal | `docs/terrain-runtime-patch.md`; seven CPU tests, exhaustive ray reference, actual DEM/Jolt component probes; no live scene/GPU wiring |
| Water | Small-volume particle fluid and large-body surface waves; common dielectric optics, bathymetry and Jolt coupling | `air-water/SKILL.md`, `docs/water-system-contract.md`; requested, not implemented/accepted |
| Moving vessel boundary | `engine/water/vessel.mjs`; finite open cylinder glass SDF, pose and angular/linear wall velocity | `tests/water-vessel.test.mjs`; CPU reference only, no fluid/render/UI integration |
| Lake basin foundation | `engine/water/basin.js`, `engine/physics/water-terrain.js`; one local triangle mesh for depth and Jolt static ground | `docs/water-basin-foundation.md`; WASM component tests, not a connected planet scene/native terrain |
| Shared shaders | WGSL chunks in `shaders/webgpu/ray-pass-manifest.js`; native assembler/build consume them | Assembly is not GPU validation |
| Backends | Browser WebGPU; native wgpu 24 Vulkan/Metal portability | No implemented WebGL fallback or MetalFX; `docs/native-render-mode-gap.md` |
| Pro ray transport | Trace/G-buffer, direct and secondary effects, atmosphere, resolve/output | Manifest plus actual callers in `native/src/gfx/pro.rs` |
| Path mode | Sampling PDFs, throughput and actual bounce loops determine capability | `ray-shading.js`, `ray-indirect-entry.js`; UI name alone is insufficient |
| Single-source scenes | Browser factories exported as Rust by `native/tools/export-scenes.mjs` | `tests/native-scenes.test.mjs` |
| Lab/Earth/orbit | Spawn, settings, sun/sky, physics identity in `engine/` and `native/src/scene/` | Three native scene paths exist, full parity still open |
| Planet precision | f64 CPU globals, local GPU/Jolt origins, full-precision metric hits | `docs/world-precision.md`; planet/orbital GPU precision pages |
| Orbital torus | `engine/ring.js`, `native/src/scene/ring.rs`; hollow glass, near/far representations | 200 km centerline altitude, 250 m tube diameter, ribs 100 m; media/coverage gates remain |
| Physics | Real Jolt WASM/native, local anchors, native radial gravity and convex shell compounds | `air-physics/SKILL.md`; `docs/native-jolt-integration.md` |
| Contact bounce | Explicit roles, Added/Persisted live pair coefficients, support-normal gating | `docs/restitution-contact-gates.md`; browser shell WASM gates in `docs/browser-jolt-orbital-shell.md` |
| Camera/controls | `engine/camera.js`, `native/src/camera.rs`; basis, free yaw/Shift roll, follow collision | Camera/ring-camera reference tests |
| Character import | `tools/character-cook.mjs`, `native/src/character/`; UV/material inventory and portable data | Material/cook tests, not filename guesses |
| Skinning | `engine/character/skinning.mjs`; prepared CPU pose and native pose path | Skinning/reference tests; preserve full mesh |
| Character direction | Local -Z forward, right/up/-forward basis, shortest-arc exponential turn | Facing/turning tests, including exact reversal |
| Visor/material | Dark AND smooth classification, dielectric Fresnel, UV-handed tangent basis | Material/reflection tests; no forced metal reflection floor |
| Mesh performance | Scalar foot-axis projection, no per-vertex world-object allocations | `docs/web-character-cpu-2026-10-02.md`; Node timing is not browser FPS |
| Character occlusion | Raster projection/winding and ray metric depth agreement | Projection tests; `rhi/character-pass.js` |
| Shadows | Analytic emitter visibility, mesh/BVH and projected paths are distinct | All-light finite-emitter posed-mesh acceptance still open; `docs/aa-resolve-review-notes.md` |
| Reflections/glass | Fresnel, medium boundaries, secondary-hit material/normal data | `air-light-transport/SKILL.md`; glass/specular/glossy passes |
| Atmosphere | Float32 metric distance, radial planet frame, sun occlusion separate from exposure | Atmosphere entry pass, native atmosphere probe/contracts |
| DOF/bokeh | Lens modes, CoC, focus and depth-aware silhouettes | `ray-lens.js`, post, DOF stability probe |
| Motion blur | Projected object/camera displacement in render pixels, centered shutter, linear HDR | `docs/motion-vector-contract.md`; energy/reference acceptance still open |
| History/frame generation | Presented-history ownership, cut/reset and view rectangle contracts | `engine/game/motion-history.js`; same-pixel blend is not full reprojection |
| Exposure/display | Linear scene/post/history; final shared blit transfers once | Native color/presentation and motion-HDR contracts |
| AA | Subpixel geometry coverage separate from texture filtering | `docs/antialiasing-audit-2026-10-01.md`; complete accepted solution open |
| Texture mips | Shared footprint foundation; secondary cones/mip candidates | `docs/mip-runtime-review-2026-10-01.md`; candidates not production acceptance |
| Performance | CPU/character subset, GPU pass timing, scene renders vs presentation | `docs/frame-performance.md`; fixed settings, median/tails |
| Native diagnostics | Deterministic motion phases, readbacks, solver execution snapshots | `native/src/motion_diagnostic.rs`; readback latency is not FPS |
| LAN WebGPU | HTTPS secure context, trusted certificate and LAN bind | `docs/lan-webgpu.md`; PC HTTP 200 does not prove Mac reachability |
| Delegation | One bounded Cursor worker, isolated snapshots, reviewed integration | `docs/agent-workflow.md`, `tools/air-agents.mjs` |

## Maintenance

World/geospatial: `engine/world.js` now has spherical/WGS84 explicit forward/
inverse, GPS-field conversion and local ENU. `air-geospatial/SKILL.md` and
`docs/world-geospatial.md` preserve permanent-assets streaming requirements and
future Sun/Moon frames. CPU tests pass; native runtime, actual streamed relief,
photo mosaics and orbital ephemerides remain open.
New-task delegation: `air-agent-workflow/SKILL.md` applies the user's economical
one-Cursor-worker workflow to new workspace tasks, not only the original goal.
Offline terrain assets: `tools/download-terrain.mjs` and `docs/offline-terrain.md`;
5461Terrarium tiles plus NOAA ETOPO global60s/polar/bathymetry source downloaded
into persistent assets/world/terrain, about769MB. Transfer/resume/PNG integrity
verified; full191working-tree tests pass. No active relief geometry or detail
photo streaming/native geospatial runtime acceptance yet.

Route graphics resources to air-render-architecture, transport to
air-light-transport, optical/temporal reconstruction to air-temporal-camera,
assets/pose to air-character-rendering, scenes/coordinates to air-world-scenes,
solver policy to air-physics and runtime evidence to air-render-validation.
Record reusable contracts in the skill and detailed measurements/failures in
linked docs. Keep failed approaches when they materially change the next decision.
Do not promote candidates from worker summaries. The full acceptance checklist
remains `docs/platform-parity-goal.md`, not a narrowed subset of this map.

### Feature Knowledge Contract

For each implemented or changed feature, maintain the following in its routed
skill or a linked repository reference. Keep this map as the discovery index,
not a second copy of implementation details.

- Source of truth: entrypoints, shared data/shader contracts and platform adapters.
- Method: the actual algorithm and why it was chosen; distinguish alternatives
  exposed in settings from methods that really execute.
- Invariants: units, coordinate frames, precision, ownership/lifetime, buffer
  layout and ordering where they affect correctness.
- Verification: reproducible command or scene/settings, expected observable
  result, and whether evidence covers assembly, compilation, GPU execution,
  visual correctness or performance. Include the tested revision/date.
- Limits: browser/native differences, unsupported cases, unfinished acceptance
  gates and failed approaches that would otherwise be repeated.

Promote verified worker discoveries from ignored worktrees into tracked skills
or references before closing the corresponding milestone. A chat message or
worker report alone is not maintained project knowledge. Preserve unverified
findings as candidates, not facts. Recheck stale evidence against current code.
Feature changes should update the corresponding map row and routed knowledge
in the same milestone; documentation must not claim completion ahead of tests.
# Private Wave Invariants Candidate

Next GPU pose consumer gates: docs/character-gpu-pose-consumers-2026-10-10.md.
Cursor31591fb8 completed but NOT integrated; source admission defects recorded in
docs/character-skinning-probe-2026-10-10.md. Probe builds; actual Vulkan identity
PASS, threshold/normal-overflow/active-bone FAIL. Fix candidate before integration.

See docs/water-wave-invariants-2026-10-10.md: ray-water.js prepares per-ray
band parameters, retains standalone sampler, unchanged root/normal/ABI contracts.
Paired GPU288 plus corruption control pass; full1001/assembly11/build484 pass.
Browser484 ready/errors empty, sampled80000RGB exact; GPU9.24/direct4.85 unchanged.
No measured speed benefit: reject performance promotion, no deploy. M4/native open.
