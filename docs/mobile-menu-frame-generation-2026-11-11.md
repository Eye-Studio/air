# Shared Ground menu and iPhone intermediate presentation

Local changes over f3e9e26d9, not pushed. User requested intermediate frames on
by default for iPhone, modern web-style menu, and Android installation.

## Intermediate frames

`Settings::frame_generation` defaults true on iOS and false elsewhere. Native
settings expose a reprojection checkbox; Path disables it. Renderer admits one
generated submission after a successful real Ray frame only when scene/history,
render size, settings and camera continuity remain valid. Camera cuts/roll,
scene/resolution changes and graph replacement force real frames.

Uses unchanged shared `post.js` fgMode2/skipScene branch. It translates the last
real post image by one bounded rounded vector, estimated at focus distance.
This is approximate camera image translation, not optical flow, depth-aware
disocclusion, perspective reprojection or moving-object interpolation. Edges
clamp, actors repeat their previous real pose. No quality/model simplification.

Generated submissions skip character pose/skinning/BVH upload, rigid/plume/fog
preparation and scene graph dispatch. They do not advance stochastic samples,
post/accum history, real-camera origin or actor history. UI and physics update
normally. Generated submissions are excluded from real-frame CPU/GPU profiles.
Counters log real and generated separately; UI FPS includes both.

Actual physical Air/A19Pro/Metal: logging progressed real61/generated59 through
real4021/generated4019 without validation/panic messages; inspected still shows
36redrawFPS. This is not36real rendered frames or movement artifact acceptance.
Final menu build retains this enabled default on both connected iPhones.

Actual Mac Metal test `AIR_GPU_BACKEND=metal cargo test --locked --manifest-path
native/Cargo.toml --lib native_post_gpu -- --ignored --nocapture` passed1/1:
known HDR pattern translated1pixel including clamped edges, prior real texture
unchanged; existing post/tile/DOF checks also pass in the same test. Host-Metal
pixel validation does not qualify full iPhone motion/latency or Android GPU.

## Shared menu

`UiLayer` loads authored ground-background.jpg, Oswald and Inter once per UI
session via packaged asset mount. Native menu uses cover crop, dark gradient,
GROUND heading, vertical scenes, gold interaction, scrolling and44pt minimum
targets. Same shared UI serves native Windows/iOS/Android; web remains unchanged.
Includes six native scenes, no unsupported web-only scene. Mobile quit hidden.
Settings action works in SceneMenu; shader diagnostics no longer cover the menu.

Neutral runtime inventory now includes art/fonts and both font license texts,
21files for actual package. Ten asset packaging tests pass; scoped native host
and window source tests pass. Both physical iPhone menus visually inspected;
Air screenshot witnesses actual list scrolling. Full settings interactions and
all scene routes remain separate from menu visual acceptance.

## Android

First21asset ARM64/native-Jolt APK installed but selected GLES with compute
limit0; request_device failed. Vulkan llvmpipe exposed65535 groups. Android host
now explicitly selects Vulkan because this engine requires compute/storage;
iOS/Desktop backend selection unchanged. Rebuild installs to existing5554 and
passes device creation, but emulator llvmpipe then SIGSEGVs in wgpu mapped staging
zeroing (128bytes, libc memset/device_create_buffer/create_zeroed_storage).
This is not accepted menu/Lab execution. Do not weaken initialization to hide
a failing mapping. Separate owned Ground trial AVD stopped/deleted; Whoisit unchanged.

Final21asset internal APK SHA256
`7bcb086ed17a335f25df3bcaca9fb60554d2adb689c4310fb71155bd46ce1460`,
125238091bytes; APK signaturev2 and16KiB alignment pass. Distinct GLES/Vulkan
failure artifacts retained in .air-agents/release-validation/android-arm64-20261111.
User copy exported as Ground-Android-arm64.apk in the originating chat.
Physical phone subsequently appeared authorized in ADB: model24115RA8EG,
Android16/arm64-v8a, Qualcomm Adreno810, Vulkan compute feature advertised.
USB attempts returned INSTALL_FAILED_USER_RESTRICTED. With user instruction to
complete installation directly, copied the same APK to Download/Ground.apk and
opened it through the ordinary DocumentsUI Files application. Accepted standard
unknown-source warning and Install in the system package installer; installation
succeeded. USB Install switch remained off; no device policy/verification bypass.

Physical menu now verified on Redmi Note14Pro+5G/Android16/Adreno810/Vulkan,
actual21asset package. Portrait Ground menu screenshot inspected. Lab selection
starts real shared Pro warmup and base pipelines, but optional specularLighting
reports Adreno 'Failed to link shaders' / 'Pipeline create failed'. Subsequent
Queue::write_buffer fails because sphere-buffer was destroyed, causing native
panic/activity exit. PID-scoped log retained in originating chat work directory.
Do not claim Lab gameplay or stable physical performance. Relaunched ordinary
menu after the failure; model/shader quality defaults were not lowered.

Pinned-source follow-up: Vulkan non-OOM pipeline errors map to Unexpected;
wgpu-core24 treats that as device loss and eagerly destroys tracked resources.
The sphere-buffer error is a subsequent write on the lost device, not evidence
of gameplay explicitly destroying it. Exact Vulkan return code/compiler reason
not captured. No device-lost callback currently installed; optional failure path
assumes base device remains usable. Extra Internal scope alone does not repair
this: pinned wgpu24 maps non-OOM core errors to Validation. Next host fix must
stop work after loss and surface/recreate renderer, independently of resolving
the Adreno shader portability failure. No default quality reduction justified.


### Physical Android device-loss follow-up

Exact Vulkan error captured on Adreno810: `ERROR_UNKNOWN` while linking
`specularLighting`. Two bounded diagnostics failed identically: changing only
workgroup8x8 to4x4 with matching dispatch, and Vulkan DISABLE_OPTIMIZATION for
that stage. Both experimental changes were reverted; exact Vulkan error logging
is retained. These failures do not establish which shader expression triggers
the driver compiler.

`gpu_health.rs` now owns a per-device sticky callback mailbox and one-shot
recovery budget. Renderer installs uncaptured-error/device-lost callbacks before
creating resources; warmup, resize, scene loading, rendering and submissions
stop after reported loss. App retires scene/GPU/UI, recreates once, stays in
menu and displays the original error without automatically retrying a scene.
Settings and lighting quality remain unchanged. Targeted App lifecycle3/3 and
standalone mailbox2/2 tests passed. Physical Adreno reproduction confirmed
return to a working menu with visible error, same process and no Rust panic.
This does not catch native driver SIGSEGV, and a second device failure does not
start another automatic recreation. Existing background compilation cannot be
force-cancelled but owns the retired device, not its replacement.


### Android Lab compatibility fix

Adreno810 rejected canonical specularLighting, then Solar and Compose with
Vulkan ERROR_UNKNOWN. Workgroup4x4 and DISABLE_OPTIMIZATION diagnostics failed.
The shared streamed query/reduce candidate retained exact Metal pixels but
still failed Local on Adreno; it was removed. Final code keeps the canonical
384-byte/five-stage compact dry Lab graph, original bindings and workgroups.

Android Lab compilation materializes a mutable local leaf before Local/Solar
lighting and stores the complete leaf afterward. Compose loads one record and
inlines its two small mixing helpers, preserving attenuation order and the exact
mix expression. Exact source guards reject unexpected generated-code drift.
This changes aggregate load/store/call structure, not ray counts, lighting,
model geometry, buffer ABI or quality settings. Root driver-internal cause is
not established. Other scenes/platforms keep their existing shader path.

Physical Redmi/Adreno810 linked all five Specular pipelines and entered Lab
with astronaut, floor and reflections visible; inspected screenshot and no
reported loss/panic during this run. HUD was about2–3FPS: compatibility is fixed
for this launch, performance is still poor and not accepted as smooth gameplay.
Final canonical-vs-rewritten Metal GPU test passed: bit-exact128x96 authored
full-BVH RGBA16F,149actor pixels,1218floor-shadow changes; OFF/OFF/ON and
150motion-pixel controls passed. Final Gradle build succeeded; APK signature and
16KiB alignment verified. Installed final APK via ADB update successfully:
SHA256 `523f06648e9e4c4e76db26c46962be890732d8b7747f7549e342538dc6accbfb`.
Original query export/profile selection was removed; shaders remain canonical
shared sources with narrowly guarded Android Lab aggregate compilation rewrite.
