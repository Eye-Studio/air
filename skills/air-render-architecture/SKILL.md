---
name: air-render-architecture
description: "Design or change RHI, GPU resource contracts, render passes, and native Vulkan/Metal portability in the Eye-Studio/air engine. Use for backend parity, bindings, buffer layouts, frame targets, and render architecture changes."
---

# Air Render Architecture

Analytic bbox terrain producer COST-CLOSED: docs/terrain-primary-cost-2026-11-05.md.
Counter-free768x432/131072tri total producer+Trace3.211/2.884ms vs .524/.459ms,
0/21positivepairs. Supersedes NEXT integration below; no unchanged retuning.
Return to current production hot-pass evidence, not more same-method trials.

Primary terrain consumer candidate: docs/terrain-primary-consumer-2026-11-05.md.
Specialize canonical Trace local-query input ONLY; retain global query/mask,
raw bodyDistance, objects/material/water ordering. Coverage admission requires
LOD0/same source/infinite reverse far/conservative near; frozen revision metadata
caches source validation, not camera checks/freshness. Actual GPU counters and
six quality cases pass; no ordinary bindings/F32-edge/water/native/FPS acceptance.
NEXT counter-free TOTAL producer+consumer cost on representative meshes before
game wiring; call reductions alone are not performance proof or global-skip proof.

Resident hitpass: docs/terrain-hit-pass-2026-11-05.md. ActualGPU clippedanalytic
rgba32float normal/distance +reverseZ, bounded completion-gated target/uniform
pool andsourceframeleases. Output read requiresissuing device+encodingencoder;
allconsumers sameencoder, rejectoverlappingviews, failedfencesquarantine. Actual
NVIDIA1600hits0fail/restoredexact/oneupload/pooled/drained, NOTordinaryconsumer/
worldbodyDistance/material/FPS. Localcandidate cannotmask earlierglobalroots.

Runtime sourcecohort: docs/terrain-source-cohort-2026-11-05.md. Source snapshot
validates exactXZ/indices/frame andmeasures f64height conversion withbound added
toLODcertificate. Sourcepublication keeps frameorigin, NOTapp cameraorigin, as
meshkey. Optional terrain-stream prepareRender joinsphysics/host commit/rollback;
syncmethodguards/finalizationerrors are explicit. RealJolt20publications PASS
withmockedGPU, notordinaryapp/prepass/FPS/native gate. Next actual renderconsumer
andworldhit competition, plus separate fine-relief sourcecohort; no default yet.

Resident mesh lifetime: docs/terrain-mesh-owner-2026-11-05.md. Host-neutral owner
keys source/revision/LOD/renderOrigin, packs48B/triangle, budgets active+prepared+
retired bytes. Prepare !=publish; commit/rollback thenfinalize. Acquire framelease
BEFOREencoding; release with ALLconsumer submissioncompletion, reject/quarantine
on failedfence. Samekey skipsupload; cameraonly updatesview. ActualbrowserGPU
two distinct buffers/rollback/readback/fivecachehits/zeroleaksPASS, notordinary
game/native/FPS gate. Source-interest change must explicitly discard candidate;
ordinary transactionalsource/physics/binding connection is next, not implicit.

Resident indexed terrain boundary: docs/terrain-resident-origin-2026-11-05.md.
Explicit96byte view =projection/viewport +camera-minus-renderOrigin xyz/pad;
subtract offset BEFOREclip/payload, leave projection camera-local. Offsetf32
budget is NOTtotalprecision. Actualmovement geometryPASS/rebasewordsNOTexact.
No allocationreuse/game/FPS gate. Receipt maps existing ordinary source owners
and next bounded mesh generation/publication/retirement boundary; don't reupload
all geometry on camera motion or reuse old-origin vertices after rebasing.

Depth clipping/reverseZ: docs/terrain-depth-clip-2026-11-05.md. Explicit clipped
vertex path handles camera/near/far crossings instead of refusing a whole mesh;
original flat triangle payload is retained. Reverse projection supports infinite
far with Greater/zero clear. Actual low-camera/1000km geometry gates PASS; old
default words exact. Not ordinary integration/body ownership/FPS acceptance.

Canonical primary camera: docs/terrain-primary-camera-2026-11-05.md. Optional
analytic factory uses ACTUAL selected proScreenUv/proCameraRay, one uniform
binding relocation only. Naga Struct.span admits native camera payloads; reports
bind exact input bytes, not just shader.5phase/right-eye/moved GPU geometryPASS;
global/bodyDistance/competingobjects/material/game/fullcost stillOPEN. Not FPSfix.

Analytic triangle coverage: docs/terrain-analytic-coverage-2026-11-05.md.
Expanded quads +EXACT canonical scalar triangle function remove local holes;
real Vulkan nearest-SET geometry gate PASS, NOT canonical F32 owner or FPS.
Single-winner F64 normal rejection at shared edge was nonunique; exact dyadic
oracle does not epsilon-expand edges. Keep globals/bodyDistance/near/stereo/cost
gates distinct. No production use; old indexed probe report remains byte-exact.

Perspective indexed hit screen: docs/indexed-terrain-hit-2026-11-05.md.
Camera-relative pro-ray-projection covers eye/jitter/Y; GPU fragment reconstructs
the exact pixel ray and plane distance, NOT interpolated length. Actual Vulkan
distance gate passes but snapped triangle-boundary normals FAIL; unused/not
game integration/FPS fix. One RGBA32 candidate texture with zero clear is NOT
canonical hit0 or authority to skip global roots/bodyDistance competition.

Shared planet material: docs/gravity-material-sharing-2026-11-05.md.
ray-scene exports one original material body plus an optional helper; complete
production WGSL remains byte-identical. Caller owns positive metric hit,
normalized matching ray/frame and actual winning visibility. No query/admission
or renderer integration is implied. Indexed first-hit/bodyDistance/normal,
stereo/jitter and whole-frame cost gates remain open; not an FPS fix.

Actual indexed terrain Vulkan gate: docs/indexed-terrain-gpu-2026-11-05.md.
Common regional integer-lattice packing +single shared depth WGSL +headless
native probe verify cropped mixed-LOD coverage/depth. Not game first-hit/lighting/
Metal/browser/VR/FPS parity. Raster local depth alone is NOT permission to skip
the global query: exclude any earlier unmasked root under exact ownership first.

Indexed terrain seam preparation: docs/boundary-locked-terrain-lod-2026-11-05.md.
Boundary-locked CPU meshes retain fine perimeter vertices while simplifying
interiors; topology is NOT the regular two-triangle grid consumed by DDA/Jolt.
Do not route them through that adapter or assume independent F32 tile transforms
preserve identical shared edges. Explicit GPU ownership/packing remains open.

Geometry LOD planning: docs/geometry-lod-foundation-2026-11-05.md. Generic
pure selection uses producer-certified metre errors and FINAL output pixels,
all perspective views/eyes, near-plane fallback and hysteresis. Never infer
complete LOD by dropping triangles or silently downsample collision meshes.
Planar-grid producer is separate from world acquisition and graphics policy;
modules are not yet active rendering/native/FPS acceptance.

Browser policy/single-exit screen: docs/browser-relief-single-exit-2026-11-05.md.
LoadedChrome156.0.8078.73 pinsDawn0caf3649; normalcompute DXC sourcepolicyO3,
nativeNaga/debugOd profile isNOT Chrome pass attribution. UnmodifiedTintCLI's
DXC2021/synthesizedbindings areNOT browser HLSL. Capture-only root-loop rewrite
compiled39974ms, no faststartup/dispatch/equality/FPS acceptance; notpromoted.

Native reflection demand: docs/native-reflection-demand-2026-11-05.md.
Selectivemainf5fc94157 nowindependentlypasses3GPU/107Rust/2963Node/build gates;
Deploy41975502953SUCCESS/publicf5fc94157 exactHTTPS+same-tab menuverified.
Latermain00343b092 docs-only; no privatebranchwholemerge orEarthFPSclaim.
Cargo exports16feature masks from canonical JS reflection-demand, browser uses
same needsGlossy. FrameOptions skips dry/OFF/nonGI Specular; water/consumers retain,
world stillprepares mandatoryGlass. Bypass atmosphere readsGlass/Direct, notstale
Specular. ActualVulkanLab OFF/OFF/ON poison+936B equality/recoveryPASS; NOTWorldDry
Glass/water/game/EarthFPS acceptance. Combinednative compilation remainsunsplit.
Latercandidate gates nowPASS: actualWorldDry221Ringpixels/two1768B color+focus+
Glassmatches/Specularpoisonuntouched/emitteromit+recovery; WorldWater10x6600B
matches/poisonoverwritten evenOFF/Beer+emittercontrols. Cleanmain/app/FPSseparate.

DXC internals and closed terminal-inline screen: docs/dxc-internals-2026-11-05.md.
Exact cfg-gated HLSL/argv export +Compile/Validate scopes preserve policy. Tools-
only Solar source injection must validate recursive resource types, entry IO,
record ABI and reject override workgroups; arena handles are NOT type identity.
Native debug inliner cost is not Chrome attribution; total PSO cost gates changes.

Optional native compiler attribution: docs/dx12-compile-phases-2026-11-05.md.
Default-out HAL feature +exactshaderselection scopes lowering/DXC-or-FXC wrapper/
pipeline-state API without changing inputs/flags. NativeDEBUG policy and Naga
cannot stand in for ChromeTint/release; compiler wrapper includes validation.
Actual OFF/ON full-output+record identity required before interpreting times.

Native pacing: docs/native-frame-pacing-2026-11-05.md. Pure frame_pacing policy
separates background simulation/redraw; guard unsolicited render callbacks too.
Defer GPU resize to admitted frame; hidden ticks must not enqueue warmup work.
Keep real physics delta/lifecycle and immediate foreground restore. Unit/compiler
evidence is not live FPS/contention proof; future XR must use compositor activity,
not desktop mirror focus. Original native process unchanged pending runtime gate.

DXC source policy: docs/windows-dxc-header-policy-2026-11-05.md. Screen BOTH
DLL PE headers against host architecture without loading; invalid/partial
exe-sibling pairs error, absent pairs permit SDK search, invalid SDK candidates
skip without mixing members. Propagate Result before fallback. StaticDxc is
unsupported by current Cargo features: return error, never enter HAL panic.
Header/static-CRT checks are not loadability/security/runtime acceptance.
The staged November4 static-CRT EXE was Defender-quarantined; do not relaunch
another copy or claim a complete Windows package from the historical manifest.

Windows static-CRT demo: docs/windows-static-crt-demo-2026-11-04.md. Explicit
MSVC target keeps crt-static off hostproc-macros; Jolt/bridge matchCargo feature.
CMake MSVC-dependent options mustfollowproject(), and Cargo watchesCMake/Cpp
source. Actualrelease+PE/dumpbinzeroVCimports !=cleanmachine/DXC/backend/FPS.
Neutralasset inventorymustnot transitivelyimportWindows packager/policy onmobile.

iOS thin source host: docs/ios-native-host-2026-11-04.md, platform/ios/README.md.
Main-thread C ABI enters existing App BEFORE UIKit; winit owns UIApplicationMain.
Cargo rustc --crate-type staticlib is host-only override, not global outputchange.
Mobileexplicitbundle mount excludes environment/checkouts. Generic hashed asset
staging shared with Android; compiler alias sanitation and early reportinvalidating
prevent wrongSDK/stalesuccess. Windows checks !=iOScfg/Xcode/link/sign/device/FPS.

Android thin Gradle host candidate: docs/android-gradle-host-2026-11-04.md.
Single native library, pinned toolchain, actual optimized Jolt build; no copied
game/WGSL. Target-aware vendored Jolt headers/ISA must match the C++ bridge.
Actual x86_64/Jolt APK installed and rendered Lab in Android16 emulator, with
HOME/hot resume in same process. Not ARM64/device/input/FPS/design-parity gates.
Successor same151fe1987 also links actual AArch64/Jolt and builds signed/aligned
ARM64 APK (3m20s); physical-device execution and standalone XR remain unaccepted.
cc-rs flags require shell parsing for quoted paths; NDK API shared stubs must
precede base-directory static libc during linkage. No mobile/FPS readiness claim.
Gradle precreates declared output dirs: declare outer host only, let builder
create its marked payload child. Vulkan timeline submits supply ignored zero
values matching all current binary acquire/relay waits, avoiding reproduced
GFXStream null-array crash without disabling timeline synchronization. Future
timeline waits require REAL values, not zeros. Keep full array alive through submit.

APK resource host: docs/android-packaged-assets-2026-11-04.md. Keep canonical
asset IDs/existing native loaders; Android AssetManager streams an exact hashed
manifest into private storage and installs an immutable root before App. Manifest
1MiB/2048entries,256MiBfile/512MiBtotal,64KiBstream, no unchecked cache reuse or
checkout/environment fallback. No-replace publication is platform-specific;
Windows std::fs::rename replaced an empty racing directory, so use MoveFileExW
without replacement. Retain that race reproducer. Actual16file host probe and
both Android compile paths pass; no APK/device I/O/GPU/rights or FPS acceptance.

Native host boundary: docs/shared-native-host-2026-11-04.md. Single App/game/RHI
modules now in native/src/lib.rs, desktop main thin; AndroidApp from winit's
activity re-export enters same loop. rlib/cdylib; Android-only matching feature.
Suspend drops UI/renderer/surface/window and clears input, no-window pauses,
resume reloads GPU scene without actor/camera reset. Actual ARM64 cargo check
and Windows link pass; CPU/source tests do NOT prove mobile surface/GPU runtime.
NDK/link/packaging/APK assets/touch/device/iOS host remain open. Browser gameplay
parity and one-source full-engine goal are not completed by this native refactor.

Internal-representation successor:
docs/vulkan-internal-representations-2026-11-04.md. Extra exact1 process selector
is immutable per device and requires stats selection; only selected pipeline
captures IR. Raw count/metadata/data protocol bounded32per executable/16MiBtotal,
strict complete UTF-8/NUL, no retry/partial success; binary metadata only.
Actual NVIDIA617.42 returns ZERO/unavailable, not assembly. No ordinary defaults,
driver/counter/security settings or Nsight agreement changed. Pure vendor helper
module is included directly by replay CPU tests, not independently reimplemented.

Default-off static Vulkan executable diagnostics:
docs/vulkan-executable-statistics-2026-11-04.md. One patched wgpu-hal24 crate,
optional feature/dependency, device-scoped exact selector/support negotiation,
only selected compute pipeline CAPTURE_STATISTICS and immediate typed query.
Imported raw devices/default builds stay disabled. Compile-only replay uses
captured source/layouts, dispatches0; no second renderer, driver/security change
or Nsight installation. Raw anomalous counters remain uninterpreted.

Resident replay reset: docs/specular-workgroup32-2026-11-04.md. Explicit mode
owns GPU canonical input backups (extra434MB diagnostic memory), restores all
bytes before mutation/poison, waits initial submission and drains close. Atomic
variant publication includes declaration-checked per-stage workgroup metadata.
8x4variant exact but COST_REJECT; ordinary shader/pass defaults remain unchanged.

Diagnostic variant/timestamp successor: docs/specular-narrow-expand-2026-11-04.md.
Sameowner explicit timestamp-query +namedpipelineoverrides share actual GPU
resources/layouts; atomicpublish, compilefailure rollback and close drain tested.
Only groupedpass insideGPU timestamps; restore/copies outside. Narrowentryloads
candidateCOST_REJECT, so NOT production shaderfeature/default or FPSimprovement.

Same-browser submitted-source replay owner:
docs/specular-browser-replay-2026-11-04.md. DiagnosticESM reusessemanticadmission/
snapshotreadback; detachedmetadata +borrowedimmutableinputbytes, explicitrun,
exactlayouts/sampler/tileplan/group2range16, restore/poison, close-drain-before-
destroy. Actualactiveframe217 fouroutputsbitexact/negativecontrols/errors0.
Notimportedbyordinarygame; noFPS/cross-backend/nativeparityclaim. PrivateQA
stagedcapturecopy removedafterclose, originalDownloads retained.

Captured native diagnostic replay: docs/specular-native-replay-2026-11-04.md.
specular-replay bin uses submitted browser WGSL/layouts/bytes/tiles directly,
not generated native shaders/planner. Default2D/zero-offset/grouped/RGBA16F only,
unsupported variants reject; group2parameter binding16 is source-derived.
Two realVulkan overviewoutputs exact, NaNpoison andusedinput controls detected.
Not nativegame parity/FPS; preserve reflected-ground/alias/devicefeature limits.

Submitted Specular capture: docs/specular-frame-capture-2026-11-04.md. Diagnostic
only successful-source bank retention +real boundary/submit/map/drain, group2
scratch/parameter bytes and actual tile plan. Default no copies/source retention.
Do not regenerate native tile policy for replay or bind wholeparameterbuffer:
current group2:1 is size16 +dynamic offset. File lacks allocation alias metadata;
future shared allocations require it. Actual capture != replay/performance gate.

Opt-in source-owner readback: docs/scene-resource-capture-2026-11-04.md.
captureReadback=false is validated/forwarded byRHI; scene buffers inclrelief
replacement, alltexturemips, group1hit1/2/3/litColor and threeviewuniforms add
COPY_SRC ONLYtrue. Accessors retain actualhandles/defaultviews/samplerinput and
selectedslot; disposed/disabledreject. Actual25resource38.86MB GPUcopy gate PASS
inclGPUwrittencharacter tail/reliefcommitrollback/Labmips. NOT actualgameframe/
fullSpecularreplay/FPS. Stillneed singleframe/sourcebank/tile/submission owner.

Windows package rehearsal: docs/windows-demo-package-2026-11-04.md. Stage via
tools/native-demo-package.mjs using complete actual release/Jolt Cargo JSONL;
16runtime assets derived from cooked/authored/generated references, hashes and
no recursive source copy. Head identifies staging, not binary source attestation.
Actual Vulkan Lab window loaded; one119FPS HUD !=sustained performance. VC DLL/
dynamicDXC/rights/clean-machine/menu+scene parity remainOPEN; publicationReady
must stayfalse. No vendor binaries/store upload implied by local staging.

Native resources: docs/native-resource-mount-2026-11-04.md. Host-layer
native/src/platform/assets.rs selects AIR_RESOURCE_ROOT (absolute/fail closed),
exe sibling assets, macOS Resources then debug-only source fallback. Texture
warmup/character/rigid rocket/contact readers share this policy. Eleven tests
and relocated real CPU texture fingerprint pass, not complete package/mobile/
GPU/FPS proof. Keep compile-time includes distinct from runtime filesystem IO.

Specular resource closure: docs/specular-resource-closure-2026-11-04.md.
wgsl-validate --reflect uses Naga transitive per-entry global usage, not regex.
tools/inspect-specular-resources.mjs records five shared dry-Earth stages with
source hashes; query-only resources still need descriptors. Debug type strings
are not ABI; Naga24 buffer atomics are READ|WRITE, not ATOMIC. Static closure is
not an actual selected-bank capture, GPU replay or performance evidence. Existing
root/atmosphere fixtures do not close the full Specular resource set.

Mobile/XR release inventory2026-11-04: docs/mobile-and-xr-readiness.md.
Clean main has no Android Gradle/iOS Xcode host or optional OpenXR feature;
primary dirty XR implementation is NOT included by cloning main. Native
CARGO_MANIFEST_DIR asset loads are a portable-package blocker. Keep platform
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
