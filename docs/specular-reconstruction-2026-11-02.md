# Completion-Gated Reflection Reconstruction

## Status And Material Delta

New component, not installed in the game or a performance fix. Based on main
documentation78d8f733/public runtime8570b3d6, without the closed aerial research.
Previous goal turn completed full-field source/HDR/cost rejectionb1046460.
This changes the secondary-radiance sample budget/reconstruction architecture,
not the rejected sky LUT, source cohort, SSR marching or root-interval methods.

shaders/webgpu/specular-reconstruction.mjs is a small, shared pure WGSL factory
and64B parameter packer. No game/world/physics/browser dependencies or scene-sized
ray helper closure. It reconstructs ONLY current-frame UNMIXED linear HDR
secondary radiance; full-resolution primary visibility, material/base color,
own-pixel Fresnel/mixing, atmosphere, exposure and optics remain outside.
Radiance alpha is VALIDITY, never astronaut opacity or final-scene alpha.

## ABI And Safety

One64B uniform: view origin/size u32x4, normal/roughness/depth thresholds f32x4,
material tolerances/reserved f32x4, nonzero nonce/reserved u32x4.
Bindings:0uniform;1coarseRGBA32F radiance;2fullRGBA32F normal/metric-depth;
3fullcolor/reflectivity;4fullroughness/emission/flags/authoritative sphere ID;
5R32Uint sample completion;6R32Uint cell admission;7RGBA32F reconstructed signal;
8R32Uint native-rate repair mask. Float inputs use unfilterable textureLoad,
no float32-filtering feature. No scene SSBOs or history bindings.

Even view-local pixels are native anchors and may copy their OWN current ray.
Followers may interpolate only admitted opaque spheres, with exact identity,
depth/normal/material coherence and valid nonzero-weight taps inside the SAME
eye rectangle. Character/sharp/unknown/ring/water/rigid followers request native
repair. Odd/partial right/bottom edges never clamp into another eye or invent
missing rays. Primary color RGB is not filtered into the reflected signal.

Sample completion and CELL ADMISSION are deliberately separate. Both must equal
the current nonce; zero/stale tags reject. Missing/invalid radiance or guides
emit alpha-1 and repair1, not black-as-complete or a previous-frame substitute.
No-reflection/miss pixels emit a valid zero contribution, not a scene color.

## Required Producer/Frame Integration, NOT Implemented

The low-rate producer, trustworthy cell-admission algorithm, native-rate repair
dispatch and full-resolution final compositor are NOT implemented by this module.
Until an actual producer certifies secondary visibility/material/light continuity,
cell admission MUST remain zero and followers MUST use canonical native-rate
traces. Primary guide agreement alone does NOT prove secondary continuity or
prevent thin reflected geometry disappearing. Synthetic admitted fields in the
fixture are authored known signals, not a real scene certificate.

Completion/admission tags must be GPU-written only after matching producer work.
Host must own unique nonces per frame/view/source allocation; on wrap, invalidate
or replace both tag fields before reuse. Snapshot uniforms per encoded view.
End producer/certificate writes before reading them, retain resources through
submission, never alias input/output, and drain before disposal. Do not advance
tags on an unsubmitted/skipped frame. No temporal reuse is implemented here.

Repair1 is an outstanding workload, not a ready frame: execute the full-rate
reference for those pixels before composition. Keep reference-quality and budget
modes explicit; don't downscale primary geometry or enlarge final screen pixels.
Native/Vulkan/Metal may consume the same WGSL source later; no native host or
hardware/headset parity is claimed.

## Verification

Focused packing/source/Naga tests and authored GPU fixture are under
tests/specular-reconstruction.test.mjs, tools/specular-reconstruction-fixture.mjs,
tests/specular-reconstruction-gpu.html. Stage only into the existing HTTPS root:
node tools/stage-specular-reconstruction.mjs EXISTING_DIST/tests.
This validates signal math and repair requirements, not real reflections,
secondary certification, scene images, startup/FPS or default acceptance.

Actual browser WebGPU execution: all 30 authored cases passed, zero validation
or console errors, device destroyed after readback. Raw report and screenshot:
docs/evidence/specular-reconstruction-2026-11-02/. Includes constant/linear HDR,
valid black, stale/missing tags, invalid epoch, odd/offset eye boundaries,
native character/glass/sharp anchors and explicit follower repair masks.
Independent output/readback poison and an omitted-dispatch negative control
reject missing work. Execution/readback failures are NOT caught as successful
negative controls. Structural coverage requires exactly 30 unique known cases;
empty/missing/duplicate/sparse/malformed fixtures fail before device creation.
12 focused Node tests pass, including actual Naga validation. Pipeline creation
is recorded, but cache/order are uncontrolled: it is not a cold-start speedup.
Final full Node suite: 2886 tests, 2855 passed, 31 skipped, zero failed,
53.483 seconds. Final browser pipeline creation 27ms (uncontrolled cache).

Independent Popper review found and corrected vacuous empty-case acceptance and
overbroad negative-control exception handling. No production imports/defaults
changed. Do not publish this component as a scene-performance improvement.

## Opt-In WebGPU Encoder Adapter

rhi/specular-reconstruction-pass.mjs now owns explicit layout/pipeline creation
from that SAME shared source, immutable 64B per-encode uniforms and bind groups.
It does not create a device, targets, admission certificates, nonces or scene
dependencies. Callers supply textures, view rectangles, thresholds and nonce;
output/input aliases and malformed arguments reject before command encoding.
No renderer/menu imports it yet, so no automatic compilation or new default.

encode records a compute pass. Callers submit ALL preceding encodes before
retireSubmitted(); its queue fence only retires snapshots captured at that call.
Later encodes survive that fence. dispose closes further encoding immediately,
then drains the submitted queue; callers must first submit or discard pending
commands and never submit discarded commands afterward. Failed encode commands
also require caller discard/submission; failed fences do not prematurely free
possibly live resources. Targets/device always remain caller-owned.

Actual host GPU gate: 28 legal fixtures use this adapter and match independent
expected outputs/masks. Two deliberately invalid epoch fixtures retain direct
shader dispatch to test shader-side defensive behavior, not host acceptance.
The same test creates two different view rectangles: submit first, capture its
retirement fence, encode second WITHOUT submission, retire/read first, then
submit/retire/read second. Both numeric checks pass, zero GPU/console errors,
adapter drained and device destroyed. Evidence: host-gpu-report.json and
host-gpu-page.png in the existing evidence directory. Eight mock lifecycle tests
cover overlapping/rejected fences, encode failures, reentry and disposal.
This is NOT actual game frame-graph integration or native-host execution.
Final host full Node suite: 2894 total, 2863 passed, 31 skipped, zero failed,
45.835 seconds.20 focused source/packing/Naga/adapter tests passed. Independent
Cicero implemented the adapter and reviewed the coordinator GPU harness; no
actionable finding remained in the actual pending-view retirement scenario.

## Actual Transport Signal Export Bridge

shaders/webgpu/specular-signal-export.mjs derives raw field offsets from the
current generated compact transport manifest (384B records, leaf RGB offset368).
It reads the actual shaded leaf AFTER Local/Solar, before primary attenuation,
Fresnel and mixing. Only even VIEW-LOCAL pixels publish coarse HDR and current
completion nonce; no cell-admission certificate is produced. Diagnostic guide
stores roughness/sphereID/emission/classification from the same primary Hit.
This is a sample-population witness, not permission to interpolate followers.
Wet/noncompact/untiled/drifted ABIs reject. Out-of-range/incomplete/nonfinite
records do not publish completion. No new world trace or shading closure.

rhi/webgpu-glass-transport.js optionally invokes afterTile after every tile's
canonical stages and before scratch reuse. Observers may replace pipeline and
bindings; ALL binding caches are invalidated afterward. Without a callback the
command schedule and parameter bytes remain unchanged. Profiling gets an ended
observer pass. Context reports actual indirect admission: skipped work is NOT
proof of fresh records, and the capture refuses indirect production.

tests/specular-signal-runtime.html installs loopback-only wrappers around the
real manifest, transport and RHI owner, without changing generated scene shaders.
Prepare is explicit; one-frame Capture exports actual records, reads full coarse
signal/tags/primary classification after the renderer's real endFrame submission,
then drains and destroys ONLY capture resources. A first-tile omission control
must detect exactly that tile's coarse anchor footprint, not arbitrary missing
pixels. Input/output/readback poison, epoch and finite/HDR checks remain distinct
from final rendered image/HDR equivalence or timing. Unsupported work cancels the
capture but keeps rendering. Partial referenced failures quarantine allocations
until real frame submission or RHI disposal, never premature destruction.

Stage against an EXISTING HTTPS server:
node tools/stage-specular-signal-runtime.mjs EXISTING_DIST
Then /ground/specular-signal-runtime.html?qa=planet-shadows&framePerf=1&gpuPassPerf=1
uses the candidate build app and existing assets. This QA preset eagerly warms
reflection pipelines; its loading time is not ordinary progressive startup.
The bridge does NOT lower ray rate or provide an FPS improvement by itself.

Current bridge verification: four actual-manifest/packing/source/Naga tests and
13 observer tests pass. Final full suite 2911 total, 2880 passed,31 skipped,
zero failures,47.550s. Curie implemented/reviewed observer, identified capture
failure cleanup and overbroad omission acceptance; both fixed. Unsupported
observer/indirect requests now cancel capture without throwing into rendering.
Complete worker npm build144.3s passed appa41e6acc24/character3a4ffd4548/styles
be87a848e6; it predates the final indirect-context metadata bit (no scene WGSL
delta). Live QA uses its canonical non-indirect Specular path only.

Initial actual QA scene reached reflections
ready with no reported console errors; SpecularSolar pipeline creation104673ms.
Raw logs: signal-initial-startup-logs.json in the evidence directory. This is
uncontrolled cache/order/QA eager warmup, not a cold comparison or startup fix.
The corrected harness was then loaded in the SAME tab; both actual initial and
repeat QA loads remained slow. They were not controlled cold-cache experiments.

Actual bridge GPU acceptance now PASSED, not the full reconstruction feature.
View788x559/coarse394x280/12tiles: epoch101 and restored103 both110320completed,
zero missing/invalid/unexpected,5696nonzero, maxHDR1.2452126741409302. Sampled
primary population5957reflection anchors, ALL5957rough opaque spheres,0sharp/
other. Thus this specific measured scene DOES contain the target material class;
this does NOT certify followers or prove expected ray savings/quality/FPS.
Omitted first tile epoch102: exactly16384missing,93936completed; no unexpected
missing/completed pixels or invalid data. New full capture restored all tags.
Actual shader SHAef2283a882e7913a2bd9619d1133e82c0a975c902a84208a0ad1e2f143819580
matches independently generated/archived signal-export.wgsl. Raw positive,
omitted/restored reports and screenshots, both startup logs and final Node log
are retained beside earlier evidence. Console errors0. No native execution,
mixed final-HDR equality, actual interpolation, frame-cost or default promotion.

## Full-Quality Native Repair/Composition Bridge

createSpecularNativeExport adds an explicit separate factory; the original
coarse-only WGSL SHA remains unchanged. It writes eight storage textures: three
coarse outputs plus five full native fields (unmixed radiance, own base RGB/mix
weight, normal/metric distance, albedo/reflectivity, material/identity). Offsets
come from the SAME compact record manifest. Every local pixel is initialized;
invalid/missing records retain invalid native/base sentinels. Active reflective
weights must be finite in [0,1]. Nonreflection uses a negative base-weight
sentinel only after valid record preparation, never an alpha/opacity shortcut.

shaders/webgpu/specular-signal-compose.mjs is a small explicit dry-only source.
It takes reconstruction/mask, native radiance, own base-weight and canonical
Specular output. Mask0 selects valid reconstruction/status1; mask1 selects valid
native repair/status2; invalid data yields status3/canonical fallback. Valid
nonreflection copies canonical/status0. mix() is unchanged; canonical packed
atmosphere-distance alpha is copied, not replaced by signal validity. No second
Fresnel, exposure, tone mapping or water attenuation. Finite/half-range guards
prevent publishing a successful invalid RGBA16F output. Optional reference output
exists only for validation; the ordinary source omits that binding entirely.

The loopback harness's nativeBridge=1 path exports the actual current records,
then synchronously appends reconstruction, composition and readback on a separate
encoder AFTER the main endFrame submit and BEFORE yielding to another RAF.
cellAdmission is deliberately zero: only native anchors are reconstructed;
reflective followers use their existing full-rate result. Canonical fxTemp is
accepted only for full mono views without later Glossy/Indirect contributions;
otherwise capture cancels. RHI targets/device remain owned by the scene.

Native-bridge gate requires bit-identical RGBA16F RGB AND packed alpha across the
whole owned view, nonzero status1 AND status2 populations, and zero invalid data.
Omission control additionally requires invalid/status3 exactly in the omitted
FULL tile, not arbitrary missing pixels. This compares pre-atmosphere Specular
transport, not final character/optics/display output. Final source tests/Naga
and a real-scene run have distinct acceptance scope.

These five full-resolution export maps/reference/readbacks are DIAGNOSTIC
resources, not the proposed steady-state performance budget. Production must
reuse primary G-buffer views and bound transient repair state; do not install
this debug bandwidth/allocation path as a default optimization. Low-rate work
scheduling and trustworthy secondary admission remain unimplemented.

Browser compiler discrepancy found and corrected: Naga accepted the initial
native-export constant bitcast<f32>(0x7fc00000u), but actual Chrome/Tint rejected
it at creation with 'value nan cannot be represented as f32', line26:41. The
native base invalid sentinel is now finite (0,0,0,2), outside valid mix [0,1].
The archived native-export-runtime.wgsl is deliberately that REJECTED revision,
used only as a negative creation control. Do not mistake it for accepted WGSL.
The fixed native export, normal/reference compositor and reconstruction all
created actual browser pipelines (47.1/32.8/32.0/34.8ms, cache uncontrolled).
native-browser-compile.json/png captures structured errors and scope. No GPU
dispatch was performed by this compiler-only page; native chain acceptance is
separate. QA Prepare now hot-imports ONLY small bridge factories so later shader
fixes do not restart the expensive unchanged scene; compilation messages expose
their actual non-enumerable message/type/line fields. Capture is disabled until
ALL bridge pipelines are ready, including after a failed preparation attempt.

### Actual Native Chain Acceptance

Final fixed source, actual same-view current-frame WebGPU chain,788x559:
native export -> existing reconstruction RHI -> compositor -> independent
RGBA16F canonical reference. Epoch101 and restored103 BOTH compare all440492
pixels:1321476RGB half words and440492packed-alpha half words, ZERO differences.
GPU status counts416710nonreflection/5957native anchors through reconstruction/
17825native repairs/0invalid. All110320coarse samples current/finite; no stale
completion. Native shader SHAbcfab1a1a558b239cca97597cd02f50b243afa49ea36e07aab71890c90b9fbc9
matches independently generated native-export-accepted.wgsl. Exact staged source
identities (including hot-loaded factories) are in native-runtime-artifacts.json.

Epoch102 omission control finds EXACTLY65536full-pixel status3 values in the
omitted256x256tile,16384coarse samples missing, no unexpected invalid/missing
outside it. Reference-color fallback deliberately keeps RGB/alpha identical;
STATUS, not a screenshot checksum, detects absent work. Restored103 removes all
invalid status again. No console errors during the successful validation epoch.
Raw native-chain-positive/omitted/restored JSON and screenshots and scoped console
log are retained in the evidence directory. ALL final guards were in the loaded
successful harness/factories; the earlier creation failure is a separate record.

Admission remains ZERO: this proves safe native-rate repair and original mixing,
NOT interpolated reflective followers, fewer traced rays, display/actor/optical
equivalence, multiple views, native backend or a frame-time gain. Diagnostic
allocations/reference passes lie outside production GPU timer bookends and must
never be timed as a purported optimization. Main/public defaults remain unchanged.
Final Node2921total/2890PASS31skip0fail45.173s;14focused export/compose tests include
actual Naga for fixed native/coarse and both compositor variants. Independent
Dewey compositor implementation/source review found the invalid-weight and later
optional-stage reference hazards; both fixed before successful live acceptance.
Final assembly/unresolved-function check passed. Complete npm build131.9s passed
appe049f48485/character3a4ffd4548/stylesbe87a848e6. Actual live accepted run used
staged appa41e6acc24 with final hot-loaded helper sources; the rebuilt app is NOT
claimed runtime-tested or deployed. cargo check --offline --manifest-path
native/Cargo.toml --bin gl-native passed29.29s (52 warnings, no automatic fixes).
Cargo validates active native modules, NOT native execution/integration of these
currently opt-in bridge factories. Build/assembly/Cargo logs are archived.
