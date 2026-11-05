---
name: air-character-rendering
description: "Debug astronaut FBX import, UV/material mapping, CPU/GPU skinning, ray/raster character agreement, depth occlusion, and animated shadow silhouettes in Eye-Studio/air."
---

# Air Character Rendering

Packed-light admission fix: docs/packed-light-shadow-demand-2026-11-05.md.
Host must use authoritative packedlinecount BEFORE BVH/refit demand, not literal0.
ShadowsOFF/pathON/packedlights>0 has no GIconsumer; preserve shadowsON, zero-light
GI, unknownpolicy and researchGPUskin dependencies. Actualpacking+producerVM
tests cover range/cap and buffers. Not EarthFPS/visual acceptance. Historical
timing sources must stay archived/pinned, never rebound to currenteditedapp.

Raster conditioning successor: docs/character-raster-conditioning-2026-11-05.md.
Retained geometry14/26 failures fit same-triangle1/256px screen rounding;12open.
Not hardware ownership/CPU parity/FPS proof. Pro hitnormal is geometric, not
normal-mapped. Preserve canonical gates/oracle. Reproduce offline inspector with
originalFBX+validatedrawbanks; no GPU rerun needed. Depth arbitration remains a
hypothesis, not a reason to tune near plane. Nsight counter gate documented.

Authored raster isolation: docs/character-raster-pair-2026-11-05.md. Actual final
NVIDIA V5 has26 canonical failed pixels despite <.72um vertex differences.
Same GPU readback current vertices through CPU upload yield bit-exact24MRTbanks;
fallback exact8/8. Routing isolated, NOT canonical/world/default/FPS accepted.
Occlusion49<50 remains failed. Preserve original CPU matrices/tolerances/history;
next offline failed-pixel triangle conditioning, no unchanged cost retry.

Combined GPU pose ordinary Earth gate: docs/ordinary-earth-skin-ab-2026-11-05.md.
Actual CPU1/GPU/CPU2 raw120samples: CPU9.7/4.8/9.6ms,GPU24.052/24.052/19.333ms.
Fixed GPU guards fail vsCPU2 despite lower CPU/interval. Controls drift~20%:
not a causal24%kernel regression claim. No default/unchangedwarmretry/waiver.
Moving exact model/eye/HDR/shadow/fallback image gates still OPEN.

Refit-only Earth default is COST-CLOSED:
docs/earth-character-refit-cost-2026-11-01.md. Do not revive it from3.9ms CPU
label alone or stale public-profile NEXT. Existing skeletal GPU pose+raster
stream sharing is distinct; ordinary moving mono/stereo/fallback image and
totalCPU/GPU gates remain. No repeated authored-kernel test or default change.

GPU pose foreground successor: docs/character-skin-foreground-screen-2026-11-05.md.
Same-owner Lab GPU/CPU/GPU/CPU/GPU has visible120-sample cost opportunity, not
Earth/default acceptance. The broad rejected-history blocker was corrected:
existing GPU preparePost protects real RGB. See admission-history-recovery-
2026-11-05.md for actual generated-shift/latch fixes and50-frame GPU evidence.
Keep GPU pose defaultOFF until remaining model/temporal/full-frame gates pass.

Browser preparation: docs/character-pro-only-2026-11-05.md. Ordinary RHI sets
internalproOnly:true: prepare existingfsPro only, not unusedlegacy surface/shadow.
SameWGSL/MRT/depth/inputs; requireProtargets BEFOREuploads. Descriptor equality,
retry, realEarth/Lab and same-device menu reentry checked. Not first-load/FPSgain
or native parity; standalone factory compatibility remainsfalse/default.

Live successor: docs/character-shadow-live-ab-2026-11-05.md. Static API passes
component cost, but actual same-owner Lab ABBA fails whole-frame tail gate
(scene interval p95+9.66%, tolerance5%). Default remains OFF; no unchanged retry
or broad FPS/native/public claim. Raw source/evidence and local A/B retained.

Static shadow-only refit successor: docs/character-shadow-static-api-2026-11-05.md.
Build-time pinned specialization produces ordinary ESM; freshness is checked
before build. Keep canonical mutable-UV refit and GPU topology ownership intact.
Separate lazy packets preserve provenance but both requested can retain 2x12MB.
Actual CPU component gate6.17%PASS is NOT whole-frame/FPS/native acceptance;
browser remains strict loopback opt-in/defaultOFF until broader gates pass.

Geometry-only constructor-flag API COST_REJECTED:
docs/character-shadow-geometry-api-2026-11-05.md. Actualmedian4.247->4.3329ms
fails5%gate despite lowerp95/allgeometryexact. Ordinaryengine restoredbyteexact;
archive/tests only. Do not promote/retry or claim stripped-source17.72%APIgain.
Baseline now frozen8e2750dd in tools/fixtures/character-shadow-bvh-eade65b7.mjs.

Enabled-shadow CPU candidate: docs/character-shadow-geometry-cpu-2026-11-05.md.
Current full-shadow readers consume node0..7/triangle0..8, NOTUV9..14; legacy
material/ray-subset prefix DOESuseUV. Isolated source-pinned UV-work removal
passes corrected CPUcomponent17.72%median gate on5authored poses, exactgeometry.
First timing GC-confounded; retain corrected raw report. NOTruntime/default/FPS.
Next deliberate geometry-only API must preserve generic mutable-UV/alias refit
contract and pass its OWN cost/runtime gates; no injected generated JS in game.

Shadow producer demand: docs/character-shadow-demand-2026-11-05.md. Browser
host can omit full CPU/GPU preparation only when shared reflection-demand policy
proves no shadow/GI consumers. Path indirect sun visibility ignores global
shadows: early host uses zero lights to retain all path frames conservatively.
Shared GPU skin needs its refit input even if shadows OFF; preserve dependency.
Never infer no-BVH from raster-only primary actor. Re-entry must reset metadata
and rebuild fresh packet. ON/OFF/ON CPU/GPU packing test covers stale tags.
No enabled-default/native/FPS improvement is implied by disabled-feature demand.

CPU normal-demand successor: docs/character-cpu-normal-demand-2026-11-04.md.
Exact all-position bake retained for feet/bounds/preflight/history; GPU pose
only needs one CPU headlamp normal. Shared skinVertices finalnormalVertex and
update cpuNormals demand preserve default full normals and CPU fallback. Actual
FBX12poses/word-exact positions/bounds/headlamp +54batch Node helper test pass;
-31.28% helper cost is NOT FPS. Real GPU checked-owner/admission four-frame
overflow+NaN-candidate+recovery gate PASS/errors0/all retired; do not repeat it
unchanged. Temporal/paired foreground/native/default/public remain separate.

Shared GPU pose consumer candidate: docs/character-gpu-pose-integration-2026-11-04.md.
Owner/raster/refit now share one branded device+encoder pose, opt-in loopback
only. Both GPU statuses reduce before display; abort drops unsubmitted work,
retirement fence failure retains buffers for retry. Actual mono/stereo run
and menu exit basic checks pass/errors0; current CPU uploads absent. CPU full
bake/contact/headlamp/bounds/history and refit pack/preflight STILL run. No FPS,
native consumer/default/public claim. Next temporal/paired cost gates; the
status-injection prerequisite is covered by the successor above. No standalone
authored kernel replay.

Shared skeletal GPU core: docs/character-gpu-skin-2026-11-04.md +ABI contract.
Existing GPU refit is NOT skinning; CPU bake and duplicate pose uploads remain.
New defensive bind/mask/pose packer+single shared WGSL/native export pass actual
idle/run/jump65,691vertices each and threshold/zero-normal control: maxposition
0.718um/normal2.23e-7/errors0. Exact JS threshold mask avoids F32(1e-4) inclusion
bug. Core alone is not RHI/game/contact/history/native runtime/FPS/default
admission. The consumer candidate above supersedes its old NEXT owner work;
preserve CPU foot/headlamp/bounds fallback and accepted-presentation history.
Do not redo standalone poses.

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
