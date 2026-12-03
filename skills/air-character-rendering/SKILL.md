---
name: air-character-rendering
description: "Debug astronaut FBX import, UV/material mapping, CPU/GPU skinning, ray/raster character agreement, depth occlusion, and animated shadow silhouettes in Eye-Studio/air."
---

Android Orbit warm CPU attribution (2026-12-03, diagnostic only): emulator
GFXStream two windows internal 540×1200, BMNG off — reported ~33 ms medians on
legacy `character.prepare` + `scene_buffers.upload_character` host buckets and
~45 ms present cadence (separate Glass GPU ~34 ms). No bounded exact CPU
optimization shipped: exact shadow-refit reuse (+34% moving matrix on synthetic
probe), constructor-flag fusion (successor 37940882), and refit-only vertex
dedup (operation-count, not frame-speed) remain rejected; `positions_and_normals`
fusion already integrated (~4% Earth prep, not phone FPS). Added compile-time
Android profile splits only: `pose` (mixer sample), `skin` (CPU skin +
`upload_pose`), `refit` (camera-relative model + full BVH refit), `upload`
(finite gate + `queue.write_buffer`) via `CharacterPrepareBreakdownClock` → log
`frame-profile CPU-character {label} n=120 pose/skin/refit/upload median-ms=`.
Zero `Instant` timers when `android-frame-profile` is off. Invariants unchanged:
same animation, previous positions, shadow packet layout, finite admission.
Regression: `breakdown_clock_tests` + `character_shadow_packet_finite_tests`;
runtime Orbit medians not re-run in this worktree (no build claim).

# Air Character Rendering

Empty legacy prefix: docs/empty-character-upload-2026-11-13.md. Initial/steady
absence skips fill/upload; removal clears once; dirty-before-write retries.
Active mutation and separate CPU-BVH/GPU-refit paths unchanged.525056bytes saved
per absent frame at8192tri capacity. Five CPU tests+actual five-state GPU bytes
pass; upload reduction only, no FPS/queue-tail cause or native parity claim.

Native shadow-packet finite gate (integrated): `native/src/gfx/scene_buffers.rs`
`upload_character` keeps the same admission contract—nonzero size, device
capacity limits, identical error text, unchanged shadow-BVH bytes and WGSL
consumer. Non-finites are rejected through `character_shadow_packet_all_finite`:
portable 8-word (`CHARACTER_SHADOW_PACKET_FINITE_CHUNK`) IEEE-754 exponent-bit
chunks, bit-equivalent to per-element `f32::is_finite` (normals, subnormals,
±0); no `unsafe`, fast-math, or target intrinsics. Unit oracle:
`character_shadow_packet_finite_tests` in the same module. Diagnostic profiler and
GPU-refit cost experiments stay isolated; only this validation scan ships.
Warm Vulkan RTX 3060 Ti Earth `640×400`, fixed pose ~802393 m, B/A/B arms
`9×120` presented windows: median of window-medians for validation +
`queue.write_buffer` 1.06465 / 1.5444 / 1.2016 ms (B1 / A / B2). Microbench on
the upload stage only—not total GPU transfer, not overall FPS/native parity.
Coordinator A/B stderr: `D:/AirBmngSeamQA/earth-scan-bab-{B1,A,B2}.stderr.log`.

Fallback ownership: ../../docs/character-fallback-owner-release-2026-11-11.md.
Character pass owns/reuses its two dummy textures through binding replacement,
destroys only owned textures on disposal. Real two-owner4x8B leak was verified
and removed; not a severeFPS fix or shadow-query activation. Respect borrowed
resource lifetime and keep GPUTexture.destroy in test mocks.

Per-view actor demand: ../../docs/forest-view-demand-2026-11-09.md. Resolve
once before drawView and reuse exact state after; culling requires no active
projected shadows. Unknown visibility stays admitted, history notifications
stay post-dispatch. Real Output A/B inputs pass, not full actor/browser FPS.

Forest receiver: ../../docs/forest-character-receiver-2026-11-09.md.
Optional240B group1/depth map on actual per-fragment world positions, lazy
map BEFORE actor, analytic incident direct-fog extinction even shadows OFF.
Default/native ABI unchanged. Real-owner D3D12 six-case numeric controls pass;
NOT astronaut/browser image/FPS or scattered sky/fog irradiance acceptance.

Persistent FBX acquisition: ../../docs/static-cache-release-2026-11-09.md and
../../docs/static-model-cache-2026-11-09.md. Optional128MiB CacheStorage owner
revalidates model/animations before parse; preserve manager/path/headers and
credentials. Not parsed-model, GPU or native caching; browser eviction possible.

Exact native CPU fusion: docs/native-cpu-skin-fusion-2026-11-06.md. Pose's
positions_and_normals shares influence reads, preserves per-stream f64 order/
f32 outputs and normal-zero branch; original standalone APIs remain. Full-mesh
bit parity across authored/blended/edge cases, component12.79%/23of24 wins and
actual native Earth A/B/A character-preparation~4%lower accepted. No BVH/model/
shader/history change; not GPU-skinning acceptance, browser FPS or phone gain.
Old APKs are not updated until rebuilt. Never replace exact oracle with a few
sampled vertices or infer whole-frame performance from component medians.

Packed-line admission: docs/packed-light-shadow-demand-2026-11-05.md. Pack actual
line arrays BEFORE character shadow demand; never pass a conservative literal0
when the real count is available. ShadowsOFF/pathON/packedlights>0 has no GI
consumer. Preserve shadowsON, zero-lightGI and unknown-policy fallback. Host VM
calls/array equality are not a GPU-image/FPS claim. No shader change required.

Browser preparation: docs/character-pro-only-2026-11-05.md. Ordinary RHI sets
internalproOnly:true: prepare existingfsPro only, not unusedlegacy surface/shadow.
SameWGSL/MRT/depth/inputs; requireProtargets BEFOREuploads. Descriptor equality,
retry, realEarth/Lab and same-device menu reentry checked. Not first-load/FPSgain
or native parity; standalone factory compatibility remainsfalse/default.

Successor37940882: shared-body constructor-flag geometry API failed actualCPU
mediangate4.247->4.3329ms; ordinaryengine restored. See renderer decision index.
Do not borrow stripped17.72%gain, promote archive, or retry branch/inline/name
variants. GenericUV/alias API remains intact; actualspecializationstillOPEN.

Enabled-shadow CPU candidate eade65b7 is indexed in renderer-candidate-decisions.
Corrected CPUcomponent17.72%median lower on5realposes; shadowBVHUVunused but
legacy materialUVrequired. Not integrated/FPS. Generic UV mutation/alias API
must survive a separate geometry-only producer integration +actual cost gate.

Browser shadow producer demand: docs/character-shadow-demand-release-2026-11-05.md.
Public b6324d952/CI41917076866 SUCCESS; trusted bytes +actual Earth ON/OFF/ON
checked/errors0. OFF BVH0ms does not imply enabled-default GPU/FPS target met.
Global shadows OFF alone is insufficient: path indirect sun visibility still
uses the real mesh BVH. Shared reflection-demand predicate + conservative zero
early light count retains all path frames; missing policy retains work. Skip
CPU/GPU producer only on proven unused ray frames, reset packet metadata and
rebuild current pose on ON. Sequential CPU/GPU ON/OFF/ON pack test prevents stale
negative node tags. No enabled-default/native/FPS gain is implied.

Ray-subset demand: docs/character-ray-demand-2026-11-04.md. Ordinary browser
raster actor does not consume the legacy ray subset; gate its construction on
characterInRayScene, preserving full CPU/GPU shadow preparation. Actual host and
packer tests cover skipped/restored subset and unchanged full BVH region. Not
runtime FPS or geometric LOD. Old sampled-triangle subset can leave holes;
never call it topology-safe simplification or substitute its proxy for real shadows.

Native sunlight visibility: docs/native-character-sun-visibility-2026-10-26.md.
Use actual live physics sphere positions and local-f64 OBBs before slot35;
planet-only visibility leaks sunlight through houses.133nativePASS/192actual
JS oracle cases/DX12+Vulkan production uniform gates pass. This is host-anchor
visibility, not per-fragment shadows/GI or full photometric parity.

Native generic rigid Pro prerequisite: docs/native-rigid-pro-2026-10-26.md.
Strict real cooker-packet loader, exact shared rigid-pro-surface.mjs export,
416B capture/32B vertices/CW/three MRTs. Full Rocket9040triangles+source atlas
render on Vulkan/DX12, two immutable histories in one submission/depth/flags/log
focus checked. No visor heuristic; ordinary Rocket scene/flight still OPEN.
Source texture URI is an FBX loader token, not a trustworthy resolved disk path;
the game must supply its explicit reviewed asset mapping.

Raster demand: docs/character-raster-demand-2026-10-26.md. Fresh posed bounds
fused into skinning; homogeneous conservative per-eye rejection before raster
upload only. Ray BVH/shadows/reflections continue. Projected-shadow bypass and
accepted-commit/re-entry history guards required; no mutable-array identity cache.
Actual offscreen0uploads/ordinary actor image pass, not whole-engine FPS.

Browser present attribution: docs/character-present-attribution-2026-10-26.md.
Opt-in prepare/encode/history plus copy/surface/upload-write counters isolate
queue writes, not view matrix preparation. Batch upload reduced local2.4ms but
worsened whole present74.65ms; REJECTED/reverted. Do not skip animated mutable
arrays by identity or call source-only per-pose caching a mono-frame solution.

Ordinary native composition: docs/native-character-composition-2026-10-25.md.
Idle actor is now in Lab/Planet host, full-BVH shadows, immutable scene/LOG-focus
copies between Atmosphere and final Output, Depth32/CW, proper ray projection,
presented camera/pose history. Vulkan/DXC actor+floor-shadow+final-motion witnesses
pass. Static actor only; controls/reflection LOD still OPEN. DX12 base-frame
repeatability fails even without actor; not full backend acceptance.

Native actor surface prerequisite: docs/native-character-surface-2026-10-25.md.
Portable cooked-v5 CPU pose/mixer + EXACT shared fsPro surface execute full mesh
on Vulkan/DX12-DXC. Four streams/CW/Depth32, per-view immutable UBO, log focus.g,
real production material JSON/flip/sRGB; corrupt images reject. Two-view previous-
pose motion witnesses pass. NOT ordinary native actor/controls/shadow integration.
Default DX12 FXC X3511 reflection-loop failure remains open; do not suppress it.

Shared BVH vector slabs: docs/character-bvh-vector-slabs-2026-10-25.md.
Keep exact division, parallel<1e-20 closed containment, near0.001/farbest,
escape/triangle predicates and any-hit/nearest policies. Pinned scalar GPU
oracle plus omission controls required; faster source syntax alone is no proof.

Vertex stream optimization: docs/character-vertex-streams-2026-10-25.md. Browser
binds pos/normal/UV/prev separately; no ordinary interleaved staging, static UVs
explicitly immutable until mesh upload. Dynamic override restores canonical UV.
Preserve remap and non-F32 conversion; same shaders/topology/previous-pose bits.

Shader-status recovery: docs/character-shadow-status-2026-10-25.md. Sampled
nonzero status selects exact CPU mesh and resets accumulation without synchronous
readback. First-frame/late-status GPU witnesses pass, not native/M4/performance.

Failure recovery: docs/character-shadow-recovery-2026-10-25.md. Failed optional
GPU setup uses full CPU mesh; encode failure discards its unsubmitted frame and
rebuilds CPU on next RAF without committing motion history. Closed owners remain
fenced until disposal. GPU shader-status rejection telemetry is still separate.

Normal backend selector: docs/character-shadow-settings-2026-10-25.md.
Persisted CPU/GPU experimental option applies on next entry, status is actual
owner, no actor suppresses refit even with URL override. Typed RHI capability,
same full mesh, CPU default. Browser option is not native/default-GPU acceptance.

GPU refit preflight fusion: docs/character-refit-preflight-fusion-2026-10-25.md.
Complete owned-plan/address/shape plus single finite/affine/budget scan; generic
dispatch validator retains its old contract. CPU encode~6.4->4.7ms observed,
unchanged GPU15.86ms; GPU refit still opt-in, not default/native/M4 acceptance.
Rocket route: docs/rocket-import-render-2026-10-25.md. Preserve UV/material/source
triangle IDs and explicit scale/up axis; components are NOT semantic stages.
Rigid pass uses private handles and caller-fenced retirement, no astronaut visor
heuristic. Match actual WASM thrust direction and f64 origin before f32 packing.
Source image/controls are verified, not ordinary launch/native/public acceptance.

Opaque visor candidate: `docs/opaque-visor-reflection.md`. No background copy
on fabric; visor-only depth-tested SSR, not full offscreen ray transport.
Actual6-case GPU numeric fixture and front Lab inspected/errors[]; native/all
scenes and matched foreground performance remain open. Preserve opaque targets.

Current full-mesh GPU refit port: docs/character-refit-current-port.md. Explicit
persisted experimental option or diagnostic URL; preserve private topology,
pose snapshots, CPU invalidation,
overflow whole-frame/history admission and borrowed-buffer retirement. Actual
numerical GPU and fixed Lab same-device A/B/A pass; default/all-scene/native/M4
and final-host refinements still need acceptance. No primitive shadow fallback.

Influence-local coefficient loads: docs/character-skin-loads.md.12 bone reads
instead of21, unchanged arithmetic and exact authored animation output bits.
Node kernel benchmark9-10% savings is not total game/browser/native/M4 FPS.
Frozen numerical oracle is test-only; do not ship a second skinning algorithm.

Latest public checkpoint: docs/character-refit-preflight-fusion-2026-10-25.md,
Publication section (23ade966). Full-ready ordinary opt-in GPU-refit Lab and
movement/jump pose checked, errors[]. Previous Lake/front/above/lower evidence:
docs/direct-prepare-owned-stores-2026-10-10.md. Historical timings are not a
matched speedup or current M4/native/100Hz acceptance.

CPU full-mesh refit: docs/character-cpu-refit-fused-2026-10-10.md. Pack padded
leaf bounds directly, reduce internal offsets in reverse preorder; preserve
all triangle/UV/transform bits and owned topology snapshots. Frozen hash-pinned
CPU oracle plus full authored idle/run/jump packets and paired browser A/B show
10-11%CPU-refit reduction after alias guard, not game FPS/GPU/native/M4/100Hz.
When UVs share the output buffer, defer leaf writes until triangle packing
finishes; snapshotting UVs would incorrectly erase original sequential alias
semantics. Scratch is lazy/retained only for that case; rerun alias oracles.


Published three-shader optimization: docs/performance-release-delivery-2026-10-10.md
and docs/perf-web-release-2026-10-10.md. Boolean shadow BVH early exit preserves
nearest callers/triangle predicates; archived oracle is hash-pinned/no Git-history
dependency. Local Lab/Lake static outer geometry is verified, not native/M4/
underwater/movement/full reflected-visor quality or100Hz acceptance.

Stereo viewport candidate: docs/character-reflection-viewport.md. Eye-local
reflection UV must map to full framebuffer with per-draw origin and half-texel
eye bounds. Initial `target` parameter failed actual WGSL compilation; renamed
textureSize passes Naga/SPIR-V with a rejected negative control. Ordinary Lab
full-group stereo and mono low-angle accepted/errors[]; Lake/M4/native remain
open. Do not confuse the12cm screen sample with ray transport.

QA camera correction: docs/character-material-live-qa.md. Old look-at QA
bases were mirrored, unlike ordinary cameras; correct albedo could therefore
appear on the wrong visible shell. Keep right=up cross forward, det+1, and
place front material views on positive actor facing. Do not change global
culling from mirrored QA images. Lamp conversion is for per-eye offsets:
mono offset is zero, not the world camera. Corrected QA front now has outward
normals and black lit visor/errors[]; ordinary/lake low-angle remains open.

lab-albedo/lab-visor-mask/lab-normal-view now select the actual front camera,
not the rear helmet; existing benchmark sides unchanged. Regression is in
tests/character-material-qa-camera.test.mjs, not rendered material acceptance.
Active character.js reflection projects a 12cm offset into sceneColor, not
a reflected-hit trace. Confirm authored albedo/mask/normals; do not darken the
atlas/F0 to hide transport errors. Full reflection/material parity stays open.

Browser exterior and initial CPU fix: docs/character-public-fix-2026-10-10.md.
Browser +Y projection uses CW exterior; native -Y stays CCW. Reusable raster
staging rewrites mutable poses, normal sqrt retains hypot extreme fallback.
795 candidate tests and ordinary night scene acceptance do not certify M4
performance or bright above/below views. Preserve full geometry/AA/shadows.

Start at `engine/character/index.js`, `tools/bake-character.mjs`,
`rhi/character-pass.js`, `shaders/webgpu/ray-character.js`,
`rhi/webgpu.js`, and character/light packing in `env/browser/app.js`.
Paths are relative to the Air repository.

Feature routing: `skills/feature-map.md`. Portable preparation lives in
`tools/character-cook.mjs`, CPU skinning in `engine/character/skinning.mjs`,
native data/pose in `native/src/character/`.

## Learned Contracts

- Authored forward is local -Z; model basis right/up/-forward has determinant +1.
  Do not mirror UVs or invert controls to compensate.
- Browser exterior pipeline uses CW; native CCW uses a different projection Y.
  Test projected triangles instead of blindly copying sign replacements.
- Visor classification is dark AND smooth, with dielectric F0 rather than a
  forced metal-like reflection floor. Preserve the albedo diagnostic.
- Use shortest-arc angular response with deterministic 180-degree reversal;
  normalized linear interpolation can stall at exact opposition.
- Animation uses finite nonnegative actual dt, no artificial minimum step.
  Previous posed vertices advance only when committing a presented scene.
- Foot support projects matrix columns onto local up once, then uses scalar
  vertex heights, no temporary world objects and no downward snap. Preserve
  full posed mesh accuracy when optimizing.

See character material/projection/skinning/turning/foot-support and animation
time tests; `docs/web-character-cpu-2026-10-02.md` contains timing limitations.

## Diagnose Before Replacing Assets

1. Identify the FBX actually loaded, mesh/material groups, UV set, texture URLs,
   and runtime asset revision. Inspect source images and embedded material
   assignments; filenames alone do not prove map semantics.
2. Isolate unlit base color and UV checker views from lighting, normal maps,
   roughness, reflections, and tone mapping. Compare against the supplied
   Mixamo/source reference without expecting identical scene lighting.
3. Verify UV indexing after welding/remapping, UV seams, texture orientation,
   wrap mode, and sRGB versus linear interpretation. Flip UV/image exactly once.
4. Build tangent-space normals from the actual UV tangent basis and handedness.
   An arbitrary world-up basis cannot preserve an authored normal map.
5. Check skin bind matrices, coordinate conversion, scale, posed normals, and
   material boundaries. The baseline importer takes only the first skinned
   mesh; do not assume all FBX parts survive.

## Keep Representations Consistent

The browser currently bakes skinned vertices on CPU and has separate raster,
ray geometry, and capsule/projection shadow paths. Determine which are active
before modifying buffers. Share pose, topology mapping, UVs, and material data
where possible; do not assume changes propagate between representations.

Collision capsules may stay approximate. Visible mesh and requested real shadow
must track the current animation. A cheaper shadow LOD needs an explicit
silhouette/error check, not a cylinder substituted without disclosure.

For multiple shadow draws, inspect GPU buffer lifetime as well as geometry:
repeated writes to one allocation before submission are not per-draw snapshots.
Check mesh occlusion against the ray scene's decoded depth in the same space.

## Verification Set

- Neutral front/back/side views: visor, chest, limbs, and UV seams.
- Idle and running poses: no detached shadow or bind-pose silhouette.
- Behind a sphere/wall, on a raised surface, and under two independently toggled
  lights; no character/shadow drawn through foreground geometry.
- Compare CPU skinning/upload time and GPU passes before/after at equal settings.

Preserve working textures while fixing unrelated shadows. If only source-level
checks were possible, do not report that the character now looks correct.
