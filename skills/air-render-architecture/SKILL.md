---
name: air-render-architecture
description: "Design or change RHI, GPU resource contracts, render passes, and native Vulkan/Metal portability in the Eye-Studio/air engine. Use for backend parity, bindings, buffer layouts, frame targets, and render architecture changes."
---

Packed grass integration: ../../docs/forest-grass-integration-2026-11-09.md.
One aligned dynamic-offset frame arena/view, bulk upload, borrowed rigid
palette and depth/shadow targets. Pin instances through real submit/fence;
discard abandoned encoders, keep eye arenas independent and borrowed inputs
alive. Actual GPU controls pass; isolated CPU timings are not whole-game FPS.

# Air Render Architecture

Returning to the native menu or replacing a warmup request marks its shared
`ShaderProgress` cancelled. Base/image and tiled transport check before the
next stage; the current driver call must finish. The worker channel remains
owned and is drained before another worker starts. Cancelled results are
not attached or reported as shader failure; a new request can queue again.

Native `world-dry-fine-relief` excludes orbital geometry and primary glass
transmission for geographic scenes without rings. The selector checks ring
absence; ordinary Orbit still uses `world-dry-relief` with glass. Specular
remains independently demanded by the existing reflection options.
Windows release DX12 smoke: `--earth-site` reached revision 1 with nonzero
Specular (~0.90 ms) and zero Glass, with no glass compilation rows. Ordinary
Orbit on the same binary compiled five Glass stages and drew Glass (~11.5 ms).
Driver cache was not controlled; this proves demand, not cold-start savings.
Ordinary authored Earth and Rocket use `world-dry` with the same orbital
exclusion; Orbit keeps `world-dry-relief`. The ring transmission GPU gate
selects the actual Orbit profile and binds its global relief packet.
RTX 3060 Ti Vulkan verified 221 ring pixels and identical color/focus/Glass
buffers with and without Specular execution under matching OFF uniforms;
the bypass left poisoned Specular untouched and emitter recovery passed.
Windows release `1a0c55058`, DX12/DXC: ordinary `--scene earth` and
`--scene rocket` both entered `world-dry`, reached revision 1 at 640x400,
and had no `compiling glass` rows and zero Glass GPU time. Specular was
1.40-1.44 ms on Earth and 0.86 ms on the launch pad. This is a startup
and demand smoke test, not a launch simulation or cross-platform FPS gate.

Native shader build ownership: Cargo invokes the shared assembler with
`--out-dir` pointing at its own `OUT_DIR/air-shaders`. Naga validators,
embedded WGSL/SPIR-V, source catalogs, and ABI constants all read that same
directory. Debug/release and different Cargo targets cannot replace each
other's generated sources. The standalone assembler retains its explicit
export behavior; Cargo never consumes the checkout's export directory.

Post session reuse: ../../docs/post-session-cache-2026-11-12.md.
Post/tile compute leaves use shared cache with per-owner post-await guards;
exact-code validated modules are shared across entries and pinned by retained/
inFlight contracts. Failures and retirement invalidate module retention. 46
selected tests/ESM and actual RTX pipeline reuse pass, not dispatch/image/FPS.
Blit/upscale/resources remain scene-local; no persistent binary-cache claim.

Pending overflow sharing: ../../docs/pipeline-overflow-sharing-2026-11-12.md.
Use device-local inFlight identity independently of retained LRU capacity.
Overflow shares consumer guards until settlement, never promotes ready results,
and participates in layout pruning; device retirement/loss clear both maps.
22 selected mock/session tests and ESM bundling pass, not ordinary GPU/startup
or FPS acceptance. No persistent cross-launch binary cache claim.

Pending cache lifetime: ../../docs/shared-pipeline-consumers-2026-11-12.md.
Immutable jobs belong to all live synchronous consumers, not only firstscene.
Any live guard may admit; allclosed preventsnewwork; device retirement wins.
Clear guards on settlement, never retain onreadyhits; eachcaller checks its own
lifetime beforepublication.22selected tests/assemblyPASS, notGPU/FPS evidence.

Startup ordering: docs/startup-priority-release-2026-11-12.md. Optional reflection
admission follows mandatory constructor awaits; same failure/disposal owner.
Actual API ordering and12unchangedimages verified; >100s pipeline waits remain
unresolved. Do not equate priority with cold-start/FPS improvement.

Rocket preview release: ../../docs/rocket-preview-release-2026-11-11.md.
Existing progressivecore nowadmits ordinaryRocket; adaptive source unchanged.
Pair-capable startup candidate REJECTED bycanonicalactorcost despiteexactRGBA.
Actual firstpreview is NOT fullcore readiness, browserFPS or nativeparity.

Regional source: ../../docs/regional-selected-admission-2026-11-10.md.
Strict regional-v1 retains primary602 fine data; ordinary dry-Earth admission
does not enable overview-only startup. RHI banks retain atomic upgrade/rollback
and borrow the canonical full-clear aerial pair. Shared Naga/native checks are
not actual selected GPU/image/FPS acceptance; root research has different normals.

Prepared fog rays: ../../docs/local-fog-prepared-2026-11-09.md. Shared WGSL
cached crossings/total and exact homogeneous core; eight scattering samples
and shadow quality retained. Actual HDR parity and isolated fog-pass timing,
not whole-game FPS. Selected native has no fog host; root native opts in.

Actor view demand: ../../docs/forest-view-demand-2026-11-09.md. Cache one
resolution before drawView; preserve history ordering and projected-shadow
demand. Actor SSR observes screen pixels later hidden by raster: no naive mask.

Forest cascades: ../../docs/forest-cascade-integration-2026-11-09.md. Far2048
and near1024 owners share complete caster list and encoder lifecycle. Keep
optional224B/320B bindings explicit, not silent default144B/240B resizing.
Near focus uses F64 origin differences; all consumers borrow both depth maps.

SVG rigid-atlas fallback: ../../docs/static-model-cache-2026-11-09.md.
Unsupported SVG ImageBitmap uses bounded Image/canvas, with abort/revoke/close
ownership. Required atlas failures retain HTTP/decode cause; Mac recovery open.

Render-owned sample ABI: `../../docs/indirect-render-sample-tick-2026-11-09.md`.
word123/prevCamUp.w is exact serial1..16777215,0time fallback,512B unchanged.
RHI/native increment once per real scene frame and share across stereo/compare;
browser explicit upload override survives replaced host packets. Keep previous
camera basis.xyz intact; don't use world time or capped accumulation count.

Post-target relief isolation: docs/post-target-relief-isolation-2026-11-07.md.
resolve/output/outputDof consume frame targets, not terrain intersections.
Keep caller validation and world optics; omit only unused relief declarations.
Lab/Earth actual-source fake-GPU requests42->41, return0; not FPS. Earth cohort
reuse was already34requests/8hits. Public5f7f4a87d/Deploy42355771161 verified.

ShaderProfile::for_scene centralizes exact existing native scene selection;
ordinary renderer and fixed replay share it. Water/lab/orbit/line-count priority
tests preserve all5defaults/custom scenes; no new global Earth activation.
Method and actual localDEM Earth+Orbit GPU gates:
docs/native-earth-fixed-frame-2026-11-06.md.

FrameState::apply_scene_settings is the ONE native scene/settings packing path;
renderer delegates then ensures render size. Fixed full Orbit GPU fixture uses
that same path and real scene/player/character/transport owners, not copied QA
math. Invariants/actual Vulkan+DX12 quality and cost caveats:
docs/native-orbit-fixed-frame-2026-11-06.md. Not browser/native parity completion.

Ordinary native Orbit now uses WorldDryRelief, conditional read-only binding18
and one immutable SceneBuffers snapshot across primary/transports/atomics.
Separate generated global capability table, offside admission before cohort
switch. Method, actual Vulkan/DX12 primary witnesses and costly Glass limit:
docs/native-orbit-global-relief-2026-11-06.md. Not Earth collider/detail/FPS parity.

Native relief storage generations: docs/native-global-relief-storage-2026-11-06.md.
Off-side immutable buffer preparation, fixed device/body scope, owner+generation
commit guards, exact-SHA reuse and retained snapshots. Actual Vulkan/DX12 binding18
QA sampler passes, NOT ordinary scene-layout/profile activation or Jolt migration.
No owner polling/readback/queue overwrite; OOM/device-loss recovery remains open.

Base global world transfer: docs/global-relief-native-transfer-2026-11-06.md.
Shared JS field producer -> LE/hash/radius manifest -> generated native contract
and immutable world packet; full real source CPU roundtrip exact. This is NOT
binding18/profile activation or collision parity. Admit owned generations and
rollback CPU/Jolt/props/GPU together before enabling ordinary Earth geometry.

Android Gradle host: docs/android-host-main-2026-11-06.md. Code-free NativeActivity
packages shared air_native cdylib + matching NDK libc++ + verified common assets.
Pinned tools, opt3/nativeJolt/locked Cargo, real artifact/ELF admission and marked
generated-only replacement; no manually dropped/stale SO acceptance. Debug-only
not publisher/store signing. Vulkan binary waits supply live ignored zeros with
timeline metadata; preserve timeline signal values and actual future wait values.
No APK/runtime/image/performance claim without current artifact/device evidence.

Shared native App: docs/shared-native-host-2026-11-06.md. lib.rs owns the one
App/renderer/scenes/input/physics; main.rs only invokes air_native::run. Android
entrypoint uses winit's matching AndroidApp, prepares verified package resources
then the same event loop. No Android renderer/game/shader copies. Native unit
and GPU tests now live in --lib, not --bin gl-native; run-native.ps1 -TestOnly
must target --lib. Suspension releases surface owners/input, retains game state;
real device lifecycle/image/thermal gates remain separate from CPU tests/checks.

Shared native resource payloads: docs/shared-native-assets-2026-11-06.md.
Neutral native-runtime-assets-package.mjs inventory ->manifest exact bytes/SHA
->platform/packaged_assets.rs streaming verification/private no-replace publish.
Keep limits/portable-ID/case-conflict/marker-last/hash checks aligned. Reuse
rehashes files without reopening archive; never overwrite corrupt cache. Mobile
assets::discover requires installed root, not environment/checkout fallback.
Android host adapter/call, iOS bundle verification and actual APK/IPA remain open.
Windows CPU materialization is not Android/iOS filesystem/runtime acceptance.

Windows demo staging: docs/windows-demo-package-2026-11-06.md. Use actual Cargo
JSONL success + gl-native opt3/debugfalse/native-jolt artifact and matching
generated rocket manifest. native-runtime-asset-inventory.mjs is the authored
asset closure; never copy whole source/cache trees. Inspect normal/delay PE
imports before output creation; optional static-CRT policy is not dynamic-load
closure. Hash-check copied EXE against inspected bytes. Refuse existing output,
retain publicationReady:false until rights/runtime/installed-game/store gates.

Desktop resource mounts: docs/native-resource-mount-2026-11-05.md.
Platform assets::discover selects explicit absolute AIR_RESOURCE_ROOT, executable
sibling assets, macOS Resources, then debug-only checkout. Invalid explicit
roots fail closed. Texture warmup propagates errors, character/rocket readers
use the same mount. Release must not borrow the compile-time checkout. This is
trusted filesystem selection, not an archive provider or symlink sandbox.
Relocated CPU decoding is not a complete installed game or mobile/VR acceptance.

Native reflection demand: docs/native-reflection-demand-main-2026-11-05.md.
CanonicalJS needsGlossy +Cargoexport16featuremasks; nativeFrameOptions omits
dryOFF/no-consumer Specular, retainswater/GI/Glossy andmandatoryprimaryGlass.
Bypassatmosphere readsGlass/Direct, neverstaleSpecular. Labpoison/OrbitGlass/
Lakewater gates are separate from ordinaryapp/FPS/backendparity/publicdelivery.
No newWGSL/default; combinednative Glass/Specular compilation remainsunsplit.

Mobile/XR release inventory2026-11-04: docs/mobile-and-xr-readiness.md.
Main has an Android NativeActivity Gradle host/internal ARM64 debug APK, not
accepted mobile runtime; no iOS Xcode host or optional OpenXR feature. The primary dirty
XR implementation is NOT included by cloning main. Native
mobile provider/device acceptance remains a portable-package gate. Keep platform
activity/surface/asset/input lifecycles outside shared gameplay/WGSL. Run
node tools/mobile-preflight.mjs (exit2 means not install-ready); the isolated
tests/mobile-gpu-probe.html only tests one WebGPU pipeline, not game/FPS.
SteamVR, standalone headset and non-Steam PC streaming have independent gates.
Never label SBS, successful Naga, SDK presence or one submitted pair VR-ready.

Research gates updated2026-11-03 in renderer-candidate-decisions-2026-10-31.md:
canonical body-query fission5fff3cfc8 is actual-world COSTREJECTED despite exact
8field images; no main implementation/default. Private primary point writer
e5fd9f9e adds safe CPU-prepare failure/UNKNOWN handling, but is not geometry LOD,
native integration or complete f32 first-crossing authority. Do not whole-merge
the older candidate; preserve main shader contracts and closed-method ledger.

Near-first curved sector DFS fcaf6d54 CLOSED; linked source/evidence in
docs/renderer-candidate-decisions-2026-10-31.md. Current canonical root on5052
authentic secondary rays: whole+23.55%/outgoing+22.39% component cost. No retry
of packing/stack/capacity/threshold/counter stripping. Nonfallback row witnesses
required; aggregate query totals can hide full fallback. Body-only cheap timing
is not a whole-Expand attribution. No body-query pass fission implemented yet.

Shared parent-elision finalizer: docs/point-parent-elision-release-2026-11-03.md.
Relative pure helper import via existing point fusion registration reaches
browser/native/test loaders, no host/RHI bindings or extra pass. Preserve
existing eligible bank guards and original source path for comparison.
Production outputs byte-match measured research transform after legacy fusion.

Compact dry Specular scheduling: docs/specular-depth-2026-11-02.md.
Use shared getSpecularTransportStages with the SAME primaryWater capability as
WGSL generation: explicitfalse selects one leaf/Z1, true/omitted retains Z4.
Browser graph/resource owners and native export must use the getter, not the
legacy constant. Shader bytes/layout/sampling unchanged; eight-field GPU exact
and bounded nonregression do not imply major Earth FPS or faster compilation.

Exact point fusion: docs/point-fusion-release-2026-11-02.md. Shared pure generator
registered by browser/native/test loaders. Apply AFTER continuation/directional/
parent rewrites and pruning; never early in transport assembly. Capture
constructor opt-out outside shadowing compilePass options. Only clear/dry/
single-v3 banks; full/v4/cloud/water unchanged. Preserve resources/dispatch/LOD.
Seven-field GPU equality and bounded6%cost gain do not prove native gameplay,
ordinary moving-view acceptance or public delivery.

Compiler source-bank priority cycles: docs/compiler-foreground-ownership-2026-11-02.md.
rhi/webgpu-pro-pipelines.js owns shared attempt tokens and parent lineage;
foreground family promotion must affect ALREADY queued descendants as well as
later children. A captured boolean or pass-name Set alone is insufficient.
Match promise+token identity on cleanup; preserve background Aerial and queued
stop/lazy admission contracts. Source/real-queue regressions prove scheduling,
not that all NVIDIA stalls or Earth FPS are fixed; WGSL formulas are unchanged.

Portable packaging: docs/web-runtime-copy-2026-11-02.md. Build's tested copy
helper preserves logical release filtering and materializes ONLY two declared,
SHA-verified geodata directory links; other included/nested/file links reject.
Do not blanket-dereference arbitrary asset links or delete developer junctions.
Keep helper in explicit deployment import closure. Actual complete output SHA/
no-link audit is separate from donors/tests, renderer FPS and native acceptance.

Adaptive dry-Earth candidate: docs/adaptive-relief-default-2026-11-01.md.
Strict complete v3/single-v4/pair startup only; absent/unknown keeps full, never
auto-overview. Preserve canonical full-clear aerial pair across source swaps,
current group0 per view, cloud OFF recovery and cancellation/rollback. New
parentSolarON live mono+stereo transitions pass basic execution; first uncached
pair preparation still137s. Clean8cc ordinarydefault nowactualsingle/aerial
ready80.37s/errors0, compare2views/fallback andrestore pass. Not pairedcold
startup/FPS/headset/HDR/native/public acceptance. Avoid repeating oldfixedCRC.
Published844e8348/deploy41293352587SUCCESS; exactHTTPS and actual publicEarth
image/errors0 verified. Solar30.486s observedpublic, NOTpairedcold/FPS. Current
decisions: docs/renderer-candidate-decisions-2026-10-31.md; oldledger archived.

Earth preview-first browser candidate: docs/earth-progressive-startup-2026-10-31.md.
Ordinary Earth only, explicit0 opt-out, precision controls and other scene
defaults retained. RHI/native defaults unchanged; final-ready/image/menu/public
gates required. No shader-math/FPS or fast final compilation claim.
Pair-v4 cost rejection/cache distinction: docs/point-pair-v4-rejection-2026-10-31.md.

Browser device/cache: docs/device-session-pipeline-reuse-2026-10-29.md.
Lazy exclusive document lease, exact explicit-layout/source cache key, no scene
resources cached; one active loss observer. Critical borrowed-resource retirement
failure retains lease for retry, later cleanup failure discards it. Pro-only,
browser-only. Public930/Deploy40919830605 and actual public Lab reentry prove
14cachehits on device1/errors[]. V2 Orbit Glass reuse is separately versioned;
V3 Orbit/FPS/first-cold/reload/native acceptance is NOT implied. See exact gates.

Ordinary repeatable scene host: docs/scene-factory-reentry-2026-10-29.md.
Fresh per-entry app closure, tracked boot/RHI/physics drain, serialized/cancellable
menu admission and owner-safe metrics disposal precede device reuse. Glass keeps
explicit full-document fallback. This precursor alone did not provide cache
reuse; the later document-device integration is described above. Preserve
clean release/runtime gates; source tests are not FPS proof.

Animation UI lifetime follow-up: docs/character-animation-ui-lifetime-2026-10-29.md.
The helper change listener also needs the scene abort signal; retiring only app
listeners leaves its captured player alive. Keep one selection handler, not the
helper plus a duplicate app handler. Event tests are not heap/GPU/cache proof.

Explicit reflection-OFF demand: docs/specular-off-demand-2026-10-29.md.
Dry/no-GI/no-forced-consumer frames may omit Specular compile/dispatch, retaining
Glass and cloud/atmosphere consumers with the actual color-owner binding.
Typed f32/NaN guards and pendingOFF->ON readiness are mandatory. Shared shaders
unchanged; browser host tests are not native parity or enabled-effect FPS proof.

Scene callback lifetime: docs/scene-callback-retirement-2026-10-29.md.
Browser scene listeners use its abort signal; RAF/diagnostic timer handles are
cancelled on close and late callbacks cannot render/update UI. Keep document
settings/menu ownership separate. Host tests are not runtime/FPS acceptance;
soft navigation/device leasing/cache integration remain separate work.

Cooperative secondary sky API candidate:
`docs/specular-cooperative-sky-2026-10-28.md`. Shared compact-tile callback
factory uses existing leaf.color/384B records and64lane ordered quadrature;
explicit dry/clear capability, no ordinary admission until GPU/cost/scene gates.

Rejected Specular six/seven-stage trials: `docs/specular-solar-splits-2026-10-28.md`.
Actual149.74s/141.72s totals do not improve recent133.60s ordinary baseline;
numeric168components exact and omission controls pass, not a speedup. Pure
transforms moved to tools/candidates, ordinary graph/source remains unchanged.
Do NOT rerun completed jobs. Next target is cooperative secondary sky quadrature,
not still more passes around the same nested atmosphere closure.

Lazy cloud banks: docs/cloud-bank-startup-2026-10-27.md. Ordinary clear startup,
one compilerTail across private clear/full banks, shared layout/stride ABI,
catch up optional demand before publish ONLY on a real frame boundary. Pending
effective cloud clone must not mutate game settings; generated frames cannot
consume the history reset. Cooperative full requires legacy cloud compositor
before readiness. OFF pauses queued target work, disposal drains both banks;
actual image/cost/native/public remain separate gates.

Cloud capability: docs/cloud-capability-2026-10-27.md. Explicit strict
cloudTransport=false removes only disabled clouds from shared graph/RHI; true
default is unchanged, no ABI/pass added. GPU pipeline86.343s/20.228s suggests
direction, not startup/FPS acceptance. Browser now uses the lazy banks above;
native remains full-capability. Never silently drop a requested ON feature.

Unaccepted header memoization: docs/relief-header-cache-2026-10-27.md.
Readonly binding18 allows invocation-private valid/invalid state; actual GPU
768components exact,256vs2208instrumented checks. Terminal279s vs217s rejects
promotion; candidate is TEST-ONLY. Dynamic loop bounds also rejected258.8s/
115.9s: docs/dynamic-atmosphere-2026-10-27.md. Do not restart completed jobs or
treat call counts as FPS/compile improvement.

Cooperative atmosphere candidate: docs/atmosphere-cooperative-2026-10-27.md.
Four rays/64lanes, shared2Ddispatch/local12sample optics, canonical equations.
Raw segment is NOT a final image; separate final compositor preserves F16/glow.
Diagnostic browser integration/lazy legacy-cloud fallback, native export/Naga;
ordinary defaults/native frame integration/full runtime acceptance remain open.

REJECTED cold-cost primary sky candidate: docs/primary-sky-ownership-2026-10-27.md.
OFF by default, internal assembly opt-in only. Automatic direct31ms came with
atmosphere213s; no startup win.24normal modules byte-identical to7ed after
restoring defaults. Explicit experimental dry-world gate moves ONLY primary sky from
compact Direct prepare to existing terminal atmosphere. Preserve RGBA16F
quantization before glow, reconstruct outside medium guard, reject custom
graphs omitting atmosphere. Lab/wet/default/secondary/monolithic unchanged.
Actual32GPU controlled cases/three mutants pass, not cost or whole-scene quality.

Dual point interests v4: docs/planet-point-camera-2026-10-27.md. Same binding18,
two bounded descriptors/samples,20635844B enabled capacity/64B disabled. Both
128B frame templates share buffer commit/rollback; validate all before writing.
Frame producer must follow actual camera composition, not just actor payload.
675actualGPU rays pass numeric gates; ordinary/native/FPS/public are separate.

Planet point-field v3: docs/point-relief-integration-2026-10-27.md. Binding18
retains v1/v2 parent, appends40float descriptor/128B local frame +point samples.
RHI metadata and buffer commit/rollback together; origin changes update128B,
not the whole height map. Shader array length is CAPACITY, not used length.
Shared point sampler uses named storage, not storage-pointer arguments rejected
by wgpu24/Naga. Ordinary data/Jolt/native/public activation remains OPEN.

Shared parser/primary pass selection: docs/shared-wgsl-selection-2026-10-27.md.
EngineWgslModuleSelector owns six generic helpers; glass exports identity aliases
only. Load shared owner before feature builders on BOTH hosts/fixtures. Six
single-entry compute passes trim unreachable funcs; preserve monolithic and
continuation INPUTS. All retained text/globals exact, no ABI change.1713Node/
15skip/Naga + native Vulkan/DX12 core warmup/capture pass; no FPS/cold-start claim.

Atmosphere pass closure: docs/relief-query-profile-2026-10-27.md. Shared manifest
historically used fail-closed module selector only for assembled atmosphere;
85918/200fn ->42686/77fn, global99554/221->53533/95. Retained functions/globals
unchanged, no ABI change. Do not prune transport inputs before continuation
builders consume wrappers. Source shrink is not measured compile/FPS gain.

Solar units/clear-air transport: docs/solar-energy-2026-10-27.md. Shared pure
header chunk, no new pass/binding/texture; numeric fixtures must consume the
actual factory. Historical emitter hashes stay unchanged via exact reviewed
solar-only restoration, never broad hash replacement. Actual WebGPU analytic
and native Vulkan/DX12 controls pass; full image/cost remains unaccepted.

Planetary source transactions: docs/planet-relief-publication-2026-10-27.md.
prepareGlobalRelief stages a separate validated storage buffer and ALL view
bind groups at idle RHI, commits/rolls back handles together, retires only the
loser on dispose. Never overwrite live relief before Jolt/host acceptance.
Candidate binding is explicit; don't pass Array.map's index as buffer arg.
Actual GPU Alps/date A/B/A/retire checks pass; no shader/pass/ABI change.

World base atmosphere: docs/world-base-atmosphere-2026-10-26.md. Browser world's
base readiness includes atmosphere independently from optional reflections,
matching native. getDispatchPlan explicitly selects litColor/fxTemp input;
atmosphereDirect group aliases binding9, output stays distinct fxColor. No
copy/new shader/double atmosphere; Lab base unchanged. Actual browser pending-
to-ready and Vulkan shared-pass controls pass; excessive haze/FPS still OPEN.
Runtime0ee26c16 public CI+exact HTTPS bytes and ordinary Earth startup verified;
do not confuse deployment with fine-pack distribution or geographic quality.

HDR metering owner: docs/hdr-exposure-meter-2026-10-26.md. Generic RHI service,
shared WGSL module/native Naga export, unexposed fxColor consumer before optics,
32B copied only after matching encoder submission, one outstanding map,<=5Hz.
No awaits in frame; dispose drains lazy compile/readback before device destroy.
ActualGPU and Earth integration verified; native runtime/all-scene cost OPEN.

Fine planetary binding18 extension: docs/fine-relief-field-2026-10-26.md.
Header slots9..15 append602square bounded elevation residency; zero offset
retains parent, no new binding/pass. Validate capacity/header BEFORE upload,
retain fine/blend gradient bounds and same CPU field. ActualGPU Alps/date
readback/reverse controls pass; no native fine upload or image/FPS acceptance.

Partial planetary children: docs/partial-imagery-2026-10-26.md. Atlas alpha is
coverage, not planet transparency. Mips average coverage-weighted linear RGB;
recover child RGB by alpha before mixing the geographic parent. No new ABI or
pass. Actual GPU mip10/disable checks pass; native photo upload remains absent.

Planet albedo/window: `docs/planet-imagery-window-2026-10-26.md`. Global day
albedo and streamed photos are sRGB resources in both hosts; mix decoded linear
colors, not old unorm/pow1.04 parent with linear child. Browser world atlas
1024/11mips, Lab1px placeholder, publish bounds after mip completion; native
photo consumer still absent. GPU color/disable gates are not FPS acceptance.

Native solver selection: docs/native-path-settings-2026-10-26.md. Typed Settings
must apply to FrameState AFTER scene presets; existing scheduler owns optional
Indirect readiness. Default Ray/off must skip actual dispatch; compiled pass
reuse is in-process, not persistent cache. Actual DX12 on/off/on checked.

Native shared Rocket plume: docs/rocket-shared-plume-2026-10-26.md. Exact browser
metric-depth WGSL,96B camera/48B bounded512 instance packet, HDR after rigid and
before optics; preserve FX alpha ZERO/ONE, sample distinct metric hit not FX.
Native uses metric occlusion without hardware depth. Actual DX12/Vulkan GPU and
ordinary web/native images/cutoff verified. Per-capture buffers not pooled yet;
no volumetric smoke/RT shadows/XR or universal100FPS acceptance.

Ordinary DX12 policy: docs/native-dxc-policy-2026-10-26.md. gfx/instance.rs
prefers complete packaged/SDK DXC pairs, respects explicit WGPU compiler choice,
keeps backend/validation flags unchanged, strict AIR_DXC_DIRECTORY, warns FXC
fallback. Metadata discovery is NOT load proof: actual HAL+Modules+Rocket image
confirmed DXC, stages30..47s ->2..5s.123nativePASS22ignored; no bundled DLLs or
universal subsecond compile guarantee. New GPU warmup test uses this same policy.
Windows demo staging (`tools/native-demo-package.mjs`) may optionally copy an
explicit offline `dxcompiler.dll` + `dxil.dll` pair beside `GROUND.exe` via
`--dxc-pair-dir` after PE x64 DLL validation; default/native `dxc_discovery`
still prefers the executable directory first. Staging records hashes only,
never SDK discovery or redistribution clearance; `publicationReady` stays false.
2026-12-05 packaged proof (`ecc9499b7`, docs/windows-demo-package-2026-11-06.md):
RTX 3060 Ti ordinary `--scene=earth`, env overrides unset — both DLLs loaded from
the staged directory; preview/canonical application 3.66/14.14 s. Separate fine
Earth offscreen synthetic harness (cache uncontrolled): 190.008 s FXC vs 26.813 s
DXC numerical pass; bytecode directPrepare 58.344/3.099 s and atmosphere
60.540/4.726 s there only — not a fine-vs-ordinary-package timing comparison and
not a universal ~7× shipping guarantee.

Ordinary Rocket composition: docs/native-rocket-gameplay-2026-10-26.md.
SceneActors::Rocket loads exact mesh/SRGB mips/atlas instead of actor. Generic
late rigid slot copies metric hits to distinct sampled input, uses owned depth,
MRT flags80 then common output/DOF; old graph wrappers unchanged. Native model
history commits after accepted submission. Ordinary DX12/Vulkan images checked;
rigid ray shadows/reflections/flame/smoke/XR still open. The observed FXC30..47s
issue is addressed by the newer DXC policy above, not another shader split.

Native content demand: docs/native-actor-demand-2026-10-26.md. WarmupRequest
keys profile+SceneActors for readiness AND stale optional/base worker acceptance.
Explicit character texture demand skips decode/NativeCharacter pipeline/BVH when
absent; preserve old WORLD/LAB constants' actor=true behavior, use WORLD_ONLY/NONE.
Actual background loader plus finite/byte-identical unused-actor Pro frames pass
Vulkan/DX12.108nativePASS22ignored at that milestone; ordinary Rocket now consumes
this demand. Not full shader specialization/FPS acceptance or new concurrency.

Native rigid Pro: docs/native-rigid-pro-2026-10-26.md. Same web WGSL bytes,
build-validated416B Frame, immutable per-view UBOs; Rgba16/32/16 metric MRTs.
Require distinct sampled scene-hit texture by actual wgpu identity, including
cloned handles; reject owner/viewport/format/size/usage before encoder mutation.
Actual source Rocket + two pre-submit captures/occlusion/motion/focus GPU-tested
on Vulkan/DX12. Now consumed by ordinary Rocket above; full ray integration open.

Explicit native asset demand: docs/native-lake-images-and-texture-demand-2026-10-26.md.
DecodedSceneTextures takes SceneTextureRequirements, not ordered world/lab bools;
WORLD/LAB/CHARACTER_ONLY/ALL or named profile-derived fields. Actual asset family/
omission tests prevent silently selecting checker fallback in a world diagnostic.

Native Lake consumer: docs/native-lake-gameplay-2026-10-26.md. Pure admission
now lives in scene/surface_packets.rs (SceneBuffers reexports for probes).
Actual scene data selects WorldWater; upload heights on scene load, immutable
origin copies before each eye trace; weather header changes do not rebuild shaders.

Native surface owners: docs/native-surface-packets-2026-10-26.md. Actual JS ABI
constants drive v1/v2 terrain/water admission and lazy storage growth. Encode
immutable f64local origin updates BEFORE each view, not queue writes shared by
stereo views; capture groups after growth. GPU two-view/rejection controls pass,
but ordinary Lake consumer/physics/optics integration remains open.

Ordinary DX12/HLSL: docs/dx12-hlsl-struct-array-2026-10-26.md. Standard wgpu
environment selection now works in renderer; default auto unchanged. Pinned
Naga24 storage-array temporary uses named-type-aware writer, preserving common
WGSL/ABI. Actual reflection pipelines/startup checked, not full visual parity.

DX12 barrier fix: docs/dx12-storage-uav-barrier-2026-10-26.md. Native vendor
wgpu-hal24.0.4 override emits same-state UAV barriers for tracked storage-image
transitions, including write-only->read-only. Do not substitute CPU waits or
duplicate passes. Remove override only after GPU chain/HDR parity gates pass
with replacement backend. Vulkan/Metal code and shared shader ABI unchanged.

Upload-admission candidate: docs/character-upload-admission-2026-10-26.md.
Size-aware probe predicts cold allocations and bypasses disabled/oversized/idle-
fragmented pools. It is NOT a reservation; only the current synchronous mono
host can rely on no interleaving. Gate after sim/audio/HUD, before packet/history
mutation; count deferred CPU separately. Default OFF, no accepted FPS gain.

Mapped character upload experiment: docs/character-mapped-upload-2026-10-26.md.
Bounded MAP_WRITE/COPY_SRC slots remap only after exact encoder submission;
map failure must preserve other unsubmitted snapshots. Host currently mono-only:
queue fallback writes cannot mix with staged copies across shared eye targets.
OFF by default; local upload gain migrated elsewhere, no full-frame acceptance.

Dense dry ownership experiment: docs/glass-dense-dispatch-2026-10-26.md.
getGlassTransportStages chooses dry Z3/full Z12 for lighting; match actual
entry legIndex mapping to descriptor depth in BOTH hosts/export. Immutable
metadata alone cannot make a sparse shader dense. Same1104B ABI/three legs;
numeric GPU equivalence and ordinary browser/native image/reverse checks pass.
Browser Glass~4% lower; no whole-engine FPS/native-total speed guarantee.

Experimental sky stage: docs/glass-sky-stage-candidate-2026-10-26.md. API-only
six-stage transform now has explicit dry-only browser/native host wiring.
Normal graphs stay five stages. getGlassTransportStages drives compiler, owner
and safe export together; native timing uses named stage slots, not positions.
Browser framePerf=1&glassSkyStage=1 / build AIR_GLASS_SKY_STAGE=1 are diagnostic
opt-ins, NOT accepted production defaults. Initial browser GPU cost regresses;
retain the five-stage default until matched runtime evidence supports promotion.

Conservative visibility: docs/character-raster-demand-2026-10-26.md. Pure actual
posed AABB + actual model/viewProj, 2px coverage guard and propagated f32 dot
error, invalid data fails open. Separate primary raster demand from ray/shadow
scene ownership; only browser character consumes it yet, not city/native LOD.

Dry Glass layout: docs/glass-hit-dedup-2026-10-26.md. Manifest-derived1104B
pixel/192B parent replaces1392B; leaf.hit is the only resolved-Hit storage.
Do not hardcode prior stride in either backend. Wet/full3024B and tile policy
unchanged. Numeric GPU/full-shader checks are distinct from ordinary FPS.

Background demand: docs/background-frame-demand-2026-10-26.md. Pure browser
5/1FPS unfocused/hidden mono policy after sim/audio/HUD, before uploads/history;
foreground/stereo/precisionQA bypass. Do not ship rejected completionbudget or
empty-submit flush as a fix. Native scheduling unchanged; isolate other GPU owners.

Bounded tiles: docs/transport-tile-policy-2026-10-26.md. Browser compact<=512B
records prefer256 (<=32MiB); larger records retain128. Freeze owner tile shape
for all views, validate128 before resource-only256 fallback. Global256 regressed
Glass and was rejected. Native policy unchanged; no overall CPU/FPS claim.

Native atmosphere input contract: docs/native-atmosphere-units-2026-10-25.md.
Use the same dimensionless thickness multiplier as browser settings. A correct
ABI offset does not prove correct units. Actual Vulkan surface/limb passes; DX12
finite primary22hits but downstream zero limb remains open, not full parity.
Live native thickness now has10..200% UI/default100%; store a multiplier and map
enable/density/thickness together after scene defaults. Same-device fresh graph
does not fix DX12 zero Output; see docs/dx12-output-isolation-2026-10-25.md.

Native actor graph slot: docs/native-character-composition-2026-10-25.md. Preserve
Atmosphere -> prepare scene/log-focus -> immutable copies -> raster fx/Hit0/Hit2
-> final Output/DOF -> post. Dedicated Depth32 and demand-owned snapshots;
full BVH upload AFTER scene upload, dynamic storage capacity, exact negative
node-count ABI. Previous camera must be relative to current f64 render origin.

Shared mip source/native Lab upload: docs/shared-material-mipmaps-2026-10-25.md.
Browser factory and native export must remain byte-identical. Generate full chains
only for actual Lab images, explicit single-mip views; reject wrong format/shape/
usage before encoding. Native texture loader is now single-path; do not restore
the former duplicate mip0-only route. Color/UV/scene parity remains separate.

Native CPU texture startup: docs/native-texture-load-2026-10-25.md. Same decoded
pixels55.14->6.23s via optimized image/JPEG dependencies in dev only; not release
FPS or a cache. Probe logs decode/resize/RGBA, fingerprints all bytes outside
timing. Preserve role/flip/cap/filter and never cache fallback placeholders.

Native progressive host: docs/native-progressive-frame-2026-10-25.md supersedes
older "ordinary frontend monolithic" status below. Shared metadata-driven four
transport owners/atomics, core-first publication, serialized compiler jobs and
owner+revision target admission. Explicit mip0 storage views; read/read aliases
allowed, writable aliases rejected. HDR16F/shared presentation; full native
parity and fast world startup remain open. Lab actual Vulkan/DXC frame passed.

Native progressive launch: `ProgressiveLaunchPolicy` resolves once per scene
warmup from typed `wgpu::Backend`, `WarmupRequest` and
`AIR_NATIVE_PROGRESSIVE_LAUNCH` (`0` off, `1` prior opt-in for `world-dry` /
`world-dry-fine-relief`, unset defaults on **Windows DX12** only for ordinary
`world-dry` Earth/Rocket actors). Renderer injects the same policy into checklist
queueing, the single `ray-warmup` worker and Windows-mono preview display (not XR).
Worker compiles trace, shared browser `preview` (`previewMain`, layout `effects`)
and output once, then publishes `RayWarmupPreviewReady` before Direct/Atmosphere
reuse the shared image-pass `Arc` owner when display is enabled. Non-candidate
platforms/backends/scenes keep canonical order. Preview failure → canonical core;
scene cancel clears preview rows; terminal warmup drops the preview session.
Loading draw: trace→preview→output into `ProPreviewTargets`, scene HDR blit without
post/history; optional passes wait for core readiness. Assembler/Naga/Cargo ≠ GPU
or visual acceptance. QA 2026-12-04 RTX 3060 Ti DX12 Jolt: Rocket launch timing
preview/canonical 4.577/10.873 s vs no-preview canonical 10.772 s; Earth PNG rotated
6.930/13.223 s → with preview 4.460/10.770 s vs without 6.940/13.241 s
(`AIR_NATIVE_LAUNCH_TIMING`, not display scanout); coordinator must verify unset
matches explicit `0` after integration.

Native first-scene present timing (opt-in QA): `AIR_NATIVE_LAUNCH_TIMING=1` enables
one-shot `log` lines with target `air_native_launch_timing` after the first successful
queue submit and `Surface::present` per scene request for (a) encoded progressive
preview blit and (b) encoded canonical post/blit separately. Elapsed ms anchor at
`App::prepare_scene_load` → `GpuRenderer::begin_scene_launch_timing` (same menu/CLI
request), not shader-ready HUD or loading overlay clear. Without the flag, still emit
a single `canonical-present-baseline` marker on first canonical present for A/B control.
Reset on scene cancel (`cancel_queued_warmup`) and each new request; no per-frame logs,
GPU readback, backend or lifecycle policy changes. Implementation:
`native/src/lib.rs` (`native_launch_timing`), `native/src/gfx/renderer.rs` (post-present hook).
Not compile-time or display-confirmation proof; coordinator owns live A/B.

Native scene profiles: docs/native-scene-profiles-2026-10-25.md. Shared-generated
capability tuples/source index, compact16B dry Direct, unchanged816B water. Guard
capture AND encode, enforce water-free buffer ownership, bind Direct target cache
to its creating pass identity. Actual Vulkan/DXC differential trace+Direct pass;
ordinary frontend still monolithic, not native fast-start/presentation parity.

Native tiled Direct: docs/native-pro-direct-2026-10-25.md. Shared catalog/source
index and RHI target metadata; immutable captured view, bounded tile scratch,
dynamic-offset parameters. Check each error scope before ready. Naga24 HLSL
cannot store array-containing structs whole; keep scalar/per-leaf stores.
Vulkan/DX12-DXC numerical acceptance passed; default FXC fails, ordinary native
game remains monolithic, compilation/performance parity still unaccepted.

Native shared trace: docs/native-pro-trace-2026-10-25.md. Browser RHI exports
detached resource metadata; Rust primary targets consume exact formats. Capture
rectangle+uniform together, never independently; geometry upload ordering still
belongs to frame owner. Shared compute keeps framebuffer Y flip, legacy fragment
alone keeps old projection. Real Vulkan/DX12 dispatch checked, not game parity.

Native scene ABI: docs/native-scene-abi-2026-10-25.md. Derive Rust offsets and
sizes from actual shared WGSL, then cross-check with Naga at build time. Frame
496B/Sphere64B (not former400/48); named packer/allocation/min-binding contracts.
Real Vulkan/DX12 typed reads/undersized controls pass. No native staged frames
or rendered-game parity implied; invalid motion correspondence is explicit.

Glossy query/expansion split: docs/glossy-expansion-split-2026-10-25.md.
Six phases/Z1,1,5,6,12,1; center-dependent offsets then stored-Hit water expansion.
Same5344B scratch and disjoint per-sample writes; no primary traceScene in expand.
Native catalog now21 modules, still not native frame execution. Actual numerical
GPU equivalence/ownership and Vulkan pipelines checked; no universal1s/FPS claim.

Scene-light capability/native export: docs/scene-light-native-stages-2026-10-25.md.
lineLighting=false only for genuinely lamp-free immutable topology, before-upload
admission guard; remaining bodies/ABI unchanged. Native catalog now exports and
Naga-validates19 canonical staged modules; Vulkan probe creates actual pipelines.
Native game still monolithic. Glossy expand112s means fast-compile gate FAILS.
Watch authored inputs, never generated WGSL, to retain Cargo Fresh builds.

Specular compact scratch: docs/specular-compact-2026-10-25.md. False-only water
capability selects384B; manifest stride drives allocation, tile ABI unchanged.
Do not use it for water scenes or infer absence of water from glass/ring presence.

Character vertex streams: docs/character-vertex-streams-2026-10-25.md. Four RHI
vertex bindings feed unchanged shared WGSL. Direct typed views preserve byte
offset/element count; static UV opt-in saves uploads, not mutable data by identity.
Old interleaved pass is a hash-pinned test oracle only, never a second backend.

Character status recovery: docs/character-shadow-status-2026-10-25.md. Private
four-byte COPY_SRC observation, first/250ms bounded asynchronous mapping after
submit; never block rendering or weaken per-frame GPU admission. Pending failures
must latch even when diagnostic CPU mode was selected before readback completed.

Character failure recovery: docs/character-shadow-recovery-2026-10-25.md.
Discard unsubmitted failed refit encoders and cancel timestamp slots, never
leave beginFrame wedged. Host retries with full CPU geometry on next RAF without
committing motion history. Optional setup failure is not cancellation recovery.

Character backend selection: docs/character-shadow-settings-2026-10-25.md.
Browser resolves preferences/diagnostic overrides against game actor presence;
RHI receives a typed characterGpuRefit boolean, not a browser URL decision.
Do not initialize actor pipelines in actorless scenes or hot-swap encoded owners.

GPU refit host preflight: docs/character-refit-preflight-fusion-2026-10-25.md.
Use complete validateCharacterShadowGpuRefitDispatch on owned packed snapshots
before writes; do not pair the generic finite validator with a second full scan.
Retain ownership/address/shape/affine/budget checks and original admission fence.

Water-free Direct compact scratch: docs/direct-compact-scratch-2026-10-25.md.
Only explicit primaryWater=false;16B record, same five stages, Gbuffer snapshot
reloaded instead of816B continuation traffic. Allocate manifest.bytesPerPixel,
retain tile bounds/readiness and reject later water topology. Water/default
sources remain byte-identical; no native compact path or all-platform FPS claim.

Direct split contract: docs/direct-solar-visibility-2026-10-25.md. Five stages,
visibility before solar color/compose/readiness; depth1 with up to4 leaves, not
four Z lanes. Visibility uses byte140 padding; keep physical sampling/816B
scratch unchanged. Ordinary runtime/errors checked, full-frame18.87ms; not
100FPS, native parity or cold-compiler acceptance.

Local/solar staged lighting: docs/split-lighting-stages-2026-10-25.md. Split
before dependency pruning, five shared stages, same per-lane leaf.color scratch;
readiness must include solar before graph admission. No new buffers. Native
remains monolithic; browser compile/image proof is not native parity or FPS.

Leaf-stage depth contract/candidate: docs/leaf-lighting-dispatch-2026-10-25.md.
Glass/specular lighting depths12/4 from shared manifest, same tile scratch/ABI.
Only disjoint leaf.color writes; no whole-record concurrent stores. Actual GPU
ownership is verified, but heavy lighting compilation remains unaccepted.

Pro leaf compiler admission/primaryWater: docs/pro-compile-admission-and-water-2026-10-25.md.
Queue only leaves, guard delayed callbacks and late publication, drain started
work, retain explicit retry. Local Pro queue is not a device-global scheduler.
Water capability is independent of ring glass; reject incompatible later frames.
Loopback Rocket QA `framePerf=1&rocketReliefCompileFairnessQA=1` (`env/browser/app.js`
→ `rhi/webgpu-pro-pipelines.js`): after canonical core ready and while a leased
`point-pair-v3-v4` bank is preparing, one serialized background leaf may run
between optional reflection leaf jobs; default foreground/background ordering and
bank commit predicates unchanged. `tests/overview-relief-banks.test.mjs` covers
ordering only, not browser GPU timing or FPS.

Rigid world composition/lifetime: docs/rocket-menu-release-port-2026-10-25.md.
Shared metric-hit snapshot and per-eye finish; preserve preliminary actor SSR.
Drain tracked uploads after abort, including mip compiler awaits, before device
destruction. Tests execute close-during-mip compilation, not just source checks.

World rocket plume: docs/rocket-live-world-2026-10-25.md. Shared small WGSL metric
depth variant, explicit unfilterable-float binding, preserved HDR depth alpha,
stereo slots and queue-ordered reuse. Transparent optics remain approximate.
Rocket plume: docs/rocket-flight-lab-2026-10-25.md. Premultiplied linear emission/
coverage, loaded opaque depth/no writes, bounded512particle/16view pool reused
only after caller GPU fence. Empty does no work. Actual browser source image;
serial-fenced QA host must not become production100FPS path.

Browser bitmap load ownership: docs/browser-bitmap-load-lifecycle.md. One
deadline/AbortController spans fetch/body/decode/resize; close late results and
successful siblings on rejection. Timeout fails explicitly, not silent texture
fallback. This is not a shader/GPU fence, mip deadline or proven old-hang fix.

Absent-world specialization: docs/absent-world-specialization.md. Feed the
same world flag to header/intersections; retain exact existing no-body returns.
Strict function boundaries and unchanged world-enabled hash are release guards.
Smaller dependency closure is not by itself faster compilation or FPS.

Boot progress task scheduling: docs/boot-task-yield.md. Progress yields must
not require presented frames; scheduler/MessageChannel/timer routes retain
port cleanup. This is not a GPU/frame fence or a cold-shader/FPS improvement.

Native medium bindings: docs/native-medium-bindings.md. Shared WGSL16/17
require real host entries even for disabled domains; two zero128B headers are
not active terrain/water parity. Probe imports production factories and passes
zero/independent-poison/restore GPU readbacks on Vulkan/DX12. Naga alone missed
the old missing host layout; full native rendering remains a separate gate.

Indirect demand and inverse HDR copy folding: docs/indirect-demand.md.
Mirror packed-f32 shader eligibility; independent optional failure/retry/dispose
jobs. Cancel only adjacent inactive glossy/indirect copies, preserve per-view
RGBA and active shader math. Actual fixed Ray Lab pixels match; active Path,
native/M4 and foreground performance gates are separate.

Optional glossy demand: docs/glossy-demand.md. Base/optional readiness and jobs
are separate; inactive glossy is an exact per-view RGBA copy, not stale scratch.
F32 eligibility and both ownership fences matter. Failures latch until explicit
retry; evict only failed compiler attempts, retaining valid stages. No FPS claim.

Transport binding state: docs/transport-bind-state.md. Cache bind state ONLY
within one pass/encode; lower layouts must share object identity, group2 key
includes object AND dynamic offset. Split diagnostics always rebind. Fewer API
commands are not measured FPS; preserve dispatch ordering and owned scratch.

World shader capability: docs/world-shader-capability.md. Immutable no-world
mode specializes only the radius accessor; fail before frame work on nonzero
body topology. All plain/staged families share the flag, native defaults true.
Source specialization alone is not measured compiler dead-code removal or FPS.

GPU refit ownership/current adaptation: docs/character-refit-current-port.md.
Refit encodes before ray consumers; admission retains previous display/history
on failure. Drain all sibling pipeline initialization before rejecting; retire
refit/admission before borrowed scene resources. Default remains CPU.

Graphics lifetime: `docs/graphics-session-lifecycle.md`. Ordinary scene picks
currently navigate and destroy the device; persistent session ownership is NOT
implemented. Do not remove device.destroy alone or claim serialized WebGPU
pipeline binaries. Preserve initial-menu zero-GPU and scene cancellation gates.

Scene-demand primary transmission: `docs/scene-primary-transmission.md`.
Browser capability filters only the four primary glass stages for no-world,
no-water scenes. Preserve secondary optics and lamp-glow atmosphere. Actual
A/B/A2 fixed-image equality passed; stable FPS and fast compilation remain open.

Rocket lazy-primary transmission QA candidate (browser policy only, not shipped
public default): `env/browser/app.js` `shouldUseLazyPrimaryTransmission` admits
ordinary dry initial-mono Rocket on the same path as Earth (`scene === 'earth'`,
no water/stereo/compare, `lazyPrimaryTransmission=0` opt-out, precision and
unsupported-topology gates unchanged). Loopback `framePerf=1&lazyPrimaryTransmission=1`
still only opts Orbit/explicit hosts; WGSL/RHI scheduling/native unchanged.
Measured local evidence `docs/agent-status.md` 2026-12-04 (`187142084`): pad
observer 736 negatives / 0 positive, camera `0/0/200000` m → sample 737 positive
`primary-view-demand`, opaque gray shell while compiling then sky through shell;
Glass pass ~23.7/24.3 ms median/p95, 120 samples, no console errors — not startup
savings, displayed FPS, HDR/native/stereo/water acceptance, or deploy proof.

Whole-module pruning candidate: docs/stage-module-function-scope-2026-10-10.md.
Shared tiled finalization preserves exact retained bodies/globals/ABI; nested
template calls need balanced scanning, including inner calls. Full912/Naga15
and initial fixed-region GPU RGB equality passed, with unchanged10.94ms cost.
Not an FPS/cold-start win by itself. Clean5f04 host normal/underwater/active
glass gates passed; paired preload optimization evidence is separate in
docs/glass-preload-guard-2026-10-10.md. Public promotion tracked in delivery doc.

Use inside the Air repository, identified by `rhi/webgpu.js`,
`native/Cargo.toml`, and `shaders/webgpu/ray-pass-manifest.js`.
Paths below are repository-relative. Reinspect current code; the audit is dated.
Use `skills/feature-map.md` and `docs/scene-light-native-stages-2026-10-25.md`
before claiming frontend mode parity. Staged export/compilation is not execution.
Read `docs/engine-layer-contract.md` when changing engine/game/host boundaries.
Preserve four product layers: standalone renderer with video settings,
gameplay engine with Jolt, world with geographic/celestial domain data, and
authored game with scenes/mechanics/assets. World emits terrain/environment
descriptions through ports, not GPU commands or live solver pointers.
Platform/RHI adapters must not become separate games. Shared algorithms/data
contracts, not matching directory names, establish portability.

## Entry Points

- `rhi.js`: browser backend selection, currently WebGPU only.
- `rhi/webgpu.js`, `rhi/webgpu-frame-targets.js`: command submission and targets.
- `rhi/webgpu-uniforms.js`, `shaders/webgpu/ray-header.js`: browser/WGSL ABI.
- `shaders/webgpu/ray-pass-manifest.js`: shared shader composition and pass order.
- `native/src/gfx/renderer.rs`, `native/src/gfx/pipelines.rs`: native execution.
- `native/src/gfx/uniforms.rs`, `native/src/constants.rs`: native ABI mirror.
- `native/tools/assemble-shaders.mjs`, `native/build.rs`: generated shaders.
- `engine/game/frame-packet.js`: game-to-render boundary.

## Workflow

1. Identify the active frontend and renderer mode. Shader generation does not
   imply native execution of that pass. Check both the manifest and its caller.
2. Before changing a resource, list producers, consumers, lifetime, format,
   units, coordinate space, and maximum range. Propagate ABI changes through
   JavaScript, WGSL, Rust, bind-group layouts, and target allocation together.
3. Keep gameplay and DOM settings outside GPU resource ownership. Prefer typed
   frame data and an explicit capability query over backend-name branching.
4. Record pipeline inputs/outputs and optional-pass dependencies. Reuse the
   shared manifest instead of adding another independent pass list.
5. Validate shader assembly, affected pipelines, and both frontends where
   affected. Report unavailable platforms rather than assuming parity.

## Fragile Contracts

- Raw meter distances cannot be stored in half floats at orbital scale.
  Choose a documented depth encoding or suitable float32 resource and update
  every reconstruction consumer. Float32 world coordinates alone also do not
  preserve centimeter detail at planet radius.
- Multiple `queue.writeBuffer` calls to one uniform allocation before a single
  command-buffer submission do not snapshot uniforms per draw. Use separate
  allocations, aligned dynamic offsets, or an indexed per-draw data buffer.
- Define projection Y, UV origin, handedness, depth range, and camera-relative
  origin explicitly. Do not solve native orientation with blind shader-text
  replacements.
- Account for bytes per pixel and peak resource lifetimes before adding targets.
  Allocate optional resources only when needed; verify resize/disposal behavior.
- CPU physics roles remain parallel to exported boxes, not new GPU ABI fields.
- Add common effects to shared WGSL composition and common scenes to the export,
  with frontend resource/input/UI adapters rather than duplicate implementations.
  Native Pro execution does not establish Standard-mode parity.

## Native Direction

Preserve WGSL/wgpu portability where practical. Vulkan and Metal are graphics
backends; MetalFX is an optional native reconstruction integration. A Metal
backend does not provide MetalFX automatically. Inspect the repository's pinned
wgpu version and official API documentation before designing interop.

Require a shared color/depth/motion/jitter/exposure/history-reset contract
before adding a temporal upscaler. Keep a working portable path when native
features are unavailable. Do not advertise hardware ray tracing or WebGL until
an implemented, tested path exists.
