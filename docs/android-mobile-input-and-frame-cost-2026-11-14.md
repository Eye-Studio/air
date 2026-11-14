# Android native input and frame cost — 2026-11-14

## Coordination and baseline

Before edits, coordinated with the existing meteora owner and fast-forwarded
from355e8381 to5bdee05b. Native input/renderer ownership was disjoint from the
remote browser/RHI work. Physical target: Redmi Note14Pro+5G, Android16,
Vulkan/Adreno810; Lab default pose,610x1356 render inside1220x2712 surface.
Keep full astronaut, shadows/reflections and original quality settings.

Actual SurfaceFlinger presentation median416.973ms/2.398FPS (125intervals)
reproduced the complaint. The movement circle showed its captured contact,
but Jolt successful_steps remained287 across a drag. `GamePlayer::advance`
returned without stepping whenever dt>.25; at2–3FPS this happened every frame.
The old HUD could report45FPS because Android advanced its clock at each event
loop turn, independently of redraw. CPU simpleperf task-clock736ms/10.01s
main thread is not wall-frame timing; sampled CPU work includes BVH refit,
skinning, character upload and memcpy. GPU attribution below is independent.

## Implemented input/clock behavior

`native/src/player/gameplay.rs` admits foreground elapsed time with
accumulator=(old+min(dt,.25)).min(.25), preserving120Hz Jolt and at most30steps.
No unbounded catch-up/backlog. `pause_clock()` clears remainder/pending jump;
App calls it at surface suspension and focus changes, resetting host time.
Android now updates simulation/FPS once at RedrawRequested, like the iOS clock
ownership; desktop scheduling remains unchanged. Touch ownership/axes and
shader quality are unchanged. Below4FPS bounded simulation intentionally runs
slower than wall time; this prevents frozen input, not slow rendering.

Real-Jolt targeted10/10 and host lifecycle3/3 passed. New tests exercise a real
TouchReducer half-radius drag at1/3s per frame versus90fixed steps, stale-jump
pause/remainder handling and a10s gap bounded to30steps. Physical follow-up
drag moved the actor/camera and Jolt steps continued (2581->4921 observations).

## Measurements and rejected compact-tile experiment

Opt-in native timestamp diagnostics were enabled for the Android build.
Fixed-spawn128 baseline APK SHA256:
3dfa836241fd626346ab93e4da4a3899eb699aee3877b57523bcac8eff385f14.
120warmed frames: GPU trace10.676/Direct122.574/Specular260.166/Atmosphere1.141/
character10.751/output7.970/post10.249/UI1.038ms. CPU skin16.901/encode4.138/
present384.327ms (wall intervals, not CPU execution). SurfaceFlinger125interval
median425.3125ms/2.3512FPS. Medians of stages must not be summed as an exact
median whole frame. Real idle animation remains active during these runs.

A selective256 scheduling candidate preserved records/equations/resolution;
Lab scratch increased to24MiB for384-byte Specular,55tiles became18. CPU planner
10/10 passed, including exact coverage/limits/partial tails. Metal production
259x131 full-BVH frame was bit-exact across tile boundaries (279actor pixels,
2299floor-shadow changes;280motion pixels). This did NOT establish a speedup.

Actual same-device/spawn B256 APK SHA256:
9f3766475923d690912d1333450504cebf8301abd1c5b8e8c7575fb4e43dd140.
GPU Direct125.348/Specular251.781ms; CPU encode2.740/present380.606ms.
No material whole-frame improvement; candidate code was removed and original
128tile policy retained. Do not promote it from reduced command count or the
Metal equality result. Rejected patch/raw logs remain in originating chat work.

Detailed original128 Specular,120frames (six-slot layout, sky absent):
Prepare54.475/Expand42.118/Lighting71.160/Solar56.509/Compose30.714ms;
outer254.909ms. This motivates inspecting aggregate materialization rather
than assuming only one lighting loop dominates. Timestamp intervals include
barriers/dependencies; they do not prove register pressure or memory traffic.

## Rejected scalar stores

Adreno previously needed aggregate adaptation to link Compact Lab shaders.
A scalar-color-store candidate retains canonical shade calls, then writes only
color.x/y/z, leaving all other leaf fields untouched. Whole-leaf fallback is
preserved. Metal canonical/whole-leaf/scalar final AND intermediate Specular
outputs were bit-exact on the authored128x96 full-BVH fixture. Adreno rejected
LocalLighting with ERROR_UNKNOWN again; scalar-store code was removed and the
working whole-leaf adaptation retained. No performance result exists for it.

## Isolated dry compact record probe (default OFF)

The existing shared dryWaterSource factory is admitted only for Lab's immutable
water-free SceneBuffers owner; enabling water is rejected before buffer writes.
Dry primary rays alone do not establish this invariant. `AIR_ANDROID_DRY_SPECULAR_SOURCE=1`
selects a separate dry384 bank; `compact` selects the isolated256-byte bank.
No flag retains canonical384. Neither candidate is a common/default capability.
`native/tools/compact-dry-specular.mjs` removes only dead Base camPos/rd/primaryHit
storage and dry identity attenuation: Base192->64, leaf176 unchanged, leaf offset
208->80, record384->256. Typed layouts, all five stages, scratch stride and
source contracts must agree. Unknown consumers/layout drift reject assembly.

Actual Metal production259x131 full-BVH final and intermediate Specular outputs
are bit-exact for both banks, including partial tiles, poisoned OFF output,
ON recovery, foreign/wet owner and stale target/revision/stride rejection.
Positive image witnesses retain279actor pixels/2299floor-shadow changes and
280motion pixels. This fixture does not qualify every view or Metal performance.

On Adreno810, dry384 Compose fell30.714->14.73ms but Specular remained244.62ms.
Compact256 first120-frame sample gave Specular189.101ms; stage medians
Prepare16.951/Expand37.493/Lighting66.801/Solar52.669/Compose15.152ms.
Reverse control is the more conservative whole-frame result: canonical A
Direct122.859/Specular245.336ms, SurfaceFlinger408.634ms/2.447FPS;
compact B Direct122.909/Specular197.745ms, SurfaceFlinger366.936ms/2.725FPS.
Idle animation remains active. These are sequential same-phone samples, not
an all-state performance qualification. Roughly10% presentation improvement
still leaves the game unplayable; do not call the rendering problem solved.
Working compact APK SHA256:
ea34b44f009a43d88e73fabd1232937aa9af6880921adefee2e8a86192071700.

## Cost attribution, not quality settings

All-shadows-OFF diagnostic: Direct13.483/Specular179.273ms. Full raster actor
with only character_bvh_nodes=0, all other shadows ON, compact256 n120:
Direct44.358/Specular191.300ms; CPU skin17.425/present236.642ms.
The latter is compile-only AIR_ANDROID_DIAG_NO_CHARACTER_BVH=1 and must never
be exported as the normal APK. Full-quality APK was restored after capture.
Thus character queries explain a substantial Direct cost, while most Specular
cost survives their omission. Differences are not additive independent costs.
Neither omission is proposed as the user's normal graphics mode.

Bind-pose versus current-pose BVH topology CPU diagnostic kept full94800triangles,
189599nodes and exact sampled any/nearest results. Idle node visits improved,
but running/jumping worsened; aggregate any11272->12574 (+11.6%). Runtime topology
remains unchanged. This CPU result supplies no GPU speedup claim.

## Rejected distance-only box shadow probe

The isolated `box_shadow_distance.rs` candidate derived a separate helper from the exact
authenticated material `intersectBox` slab body. It retains conditional tMin
update, min(tMax,t2), all comparisons/selects/rejection distances, removing only
normal/material work. Existing intersectBoxDistance is deliberately not aliased:
its max-based update and final NaN rejection are structurally different.
Only seven calls in five allowlisted shadow functions are rewritten, after
checking that the local Hit is consumed solely through .t. Nearest/material
trace, indirectSunVisibility and shared JS sources remain untouched.
`AIR_ANDROID_BOX_SHADOW_DISTANCE=1` admits only Lab Direct/Specular graph creation;
canonical compilation remains the default. Source drift/argument/material use
reject rather than silently broadening the rewrite.

Three Rust source-contract tests and six Node audits pass. Node executes actual
old distance slab bodies for10000finite F32 rays and boundary/signed-zero/inside/
tangent/threshold cases; this is not GPU arithmetic proof. NaN/Inf behavior of
the preexisting scalar helper differs and is explicitly not accepted.
Actual Metal259x131 Direct+Specular combined candidate preserves full final and
intermediate images with279actor/2299shadow/280motion witnesses, partial tiles,
OFF poison/ON recovery. Physical Adreno n120: Direct122.587/Specular195.459ms versus reverse compact control122.909/197.745ms; CPU present319.789ms. No material gain. All pipelines linked, full BVH/shadows/reflections remained ON. The early SurfaceFlinger window included menu/startup and is invalid for steady-state FPS. Candidate runtime source/flag/GPU test edits were removed; exact patch/module/APK/raw logs retained in originating chat work. The six-test CPU audit remains tracked, and the full-quality compact APK was restored.

## Rejected no-Sun Solar source probe

No stage skip: specularLightLeaf returns zero on sky misses while
specularSolarLight restores getSkyColor. Removing the stage would remove stars
even with Sun OFF. The isolated candidate removed only the exact authenticated
solar-enabled block inside shadeSolarInternal; emissive/prior, gravity night
tail and all sky/unshaded/water/status branches remained byte-identical.
A separate labeled pipeline was selected only by finite captured GPU words
atmosphereParams.x<=.5 AND packed intensity==0, with immutable dry/nonworld Lab
admission. Each encode selected canonical for Sun ON; defaults stayed canonical.
Two Rust source tests/five Node audits passed, not GPU acceptance.

The first13x9 open fixture had no positive sky omission witness. Enlarging it
to65x45 produced a positive actual-GPU omission witness. Candidate vs canonical
then FAILED exact final equality at one pixel(52,3), maxRGBA9.536743e-7.
Specular intermediate red differed .0014390945->.0014381409. Guard words were
0/0. The initially reported scratch miss/emission/status classification is
INVALID and withdrawn: the diagnostic used128-row pitch for a65-wide partial
tile, while glassTileRecordIndex uses gid.y*glassTile.extent.x+gid.x. It read
a different record. Full-texture final/intermediate comparisons are unaffected.
The differing pixel's leaf branch is unclassified; source-sensitive GPU
arithmetic is a hypothesis, not an established diagnosis.
No tolerance was relaxed. Full-actor/Sun-ON candidate gates were not reached;
no Adreno candidate run or performance result exists.

Runtime helper/dual-pipeline/flag/snapshot fields were removed. The bounded
source/branch audit remains in tests/native-no-sun-solar.test.mjs. Production
Metal regression now uses the65x45 open mirror view, requires Solar omission
to visibly fail and canonical restoration to recover exact final/intermediate
images. Full259x131 actor/partial/OFFON tests remain separate. Rejected exact
source, GPU test and logs stay in originating chat work. Phone remains on the
previous full-quality compact APK; no new candidate was installed.

## OFF Specular active-density diagnostic

AIR_ANDROID_SPECULAR_DENSITY=1 requires the isolated compact256 Lab source and
exact manifest-derived offsets isSpecular0/base.applyReflection16/leaf.hit.t112.
Normal builds allocate no probe resources. On the30th eligible single-view
encode, each normal tile finishes through Compose before a read-only counter
pass runs and scratch is reused. The five counters per tile are pixel count,
canonical active predicate !(isSpecular<.5 || applyReflection<.5), active sky,
active hit and unique nonfinite header/active-distance pixels. NaN/Inf are
unsupported for any future compaction; ordered >= comparisons alone are not
an exact replacement for the original gate. Partial tiles use extent.x pitch.

Counter storage/readback is2KiB, max64tiles; shared reduction emits five atomic
adds per64-lane group. GPU scratch is never modified. Mapping starts on a later
encode after prior submission, uses Maintain::Poll only, and reports all tiles
before total. The diagnostic frame has extra passes/barriers and must not be
used as a performance A/B sample. No indirect dispatch or workload reduction
is implemented. One frame is a pose/view sample, not an all-game density bound.

CPU in-memory shared-builder audit4/4 passes: all827160pixels/55tiles visited
exactly once, poisoned unused scratch ignored, right98/bottom76/corner98x76
sentinels correct. Actual Metal synthetic3x2 tile plus poisoned tail gives
[pixels6,active4,sky1,hit2,invalid2], including canonical NaN-header treatment;
admission CPU test passes.

Actual Adreno Lab compact256 capture (default spawn/idle, full actor/shadows/
reflections): pixels827160, active447830 (54.140674%), sky0, hit447830, invalid0.
Of55tiles,20are empty,30fully active,5partial. Each of the first four128-high
rows is inactive (78080pixels/row); row512 has11070active/78080; rows640..1152
are fully active; the bottom76-high row is46360/46360. Counts cover the full
frame exactly. This is one captured view, not a moving-camera density bound.
No indirect dispatch/compaction or speedup is established; existing inactive
shader early returns already omit shading before leaf loads. The20empty tiles
motivate review of tile-level demand, not automatic acceptance of a list pass.

Diagnostic APK SHA256:
a2ff10d4f7c85b108563550610e51b56185bb9f28a9901c0756e71c3e1ef7627.
All55raw tile records and parsed report remain in originating chat work.
The previous full-quality compact APK was restored after capture.

## Rejected exact GPU tile-demand probe

The now-removed AIR_ANDROID_SPECULAR_TILE_DEMAND=1 (or isolated test graph
tileDemandProbe:true) candidate created a separate GPU-demand owner only for exact dry compact256 Lab ABI and
five-stage/depth1 order. Prepare and Compose remain dense. After Prepare, a64-lane
read-only header reduction evaluates the exact canonical gate and writes12-byte
indirect arguments. They are GPU-cleared before EVERY tile; zero active produces
zero dimensions, any active produces the original full-tile8x8 dispatch. Expand,
Local and Solar consume these arguments; no static camera mask, CPU readback,
queue wait or lighting/source-equation change. Scratch addresses use tight
extent.x. Storage-to-indirect ordering is explicit between compute passes.

Pipeline/ABI/capacity mismatch retains canonical dense dispatch. Plan resources
are owned by the existing target/pipeline generation and captured dimensions;
existing stale owner/revision admission rejects before writes. The experiment
adds per-tile passes, reductions and barriers: outer Specular GPU timestamps
include ALL of that cost. Fine-grained per-stage timestamps are omitted for
this branch; do not substitute their absence for zero stage cost.

CPU4Node+3Rust tests pass zero/full/partial98x76/NaN/stereo-local coordinates,
reset/invalid owner and capacity models/guards. Actual Metal one-encoder
zero-active-zero indirect consumer gives[0,1,0,0]. Full259x131 production frame
matches canonical final AND intermediate Specular bytes, with positive fullactor
279/floor-shadow2299/motion280 witnesses, partial tails, stale targets and OFF
poison/ON recovery. Tests assert that compact256 really selects indirect owner
and dry384 selects dense ABI fallback; a silently disabled probe cannot qualify.
Actual stereo rendered images are not covered by these CPU coordinate controls.
Actual Adreno B120 warmed frames: Direct123.171/Specular192.180ms, CPU
encode12.410/submit.653/present308.670ms. A-before: Direct122.474/Specular195.269,
CPU encode4.295/present320.071ms. SurfaceFlinger A124intervals median358.596823ms
(2.78864713FPS), B125intervals358.596771ms(2.78864753FPS): no presentation gain.
All added GPU counter/barrier costs are included; the smaller Specular median
alone does not qualify acceleration. CPU encoding grew by about8.1ms/frame.
APK SHA256:a02bdb7c79618d1e454c81235d182b23e4605455c4283b6d2e9deac80f5ac5ff.

The candidate's runtime owner/flag/indirect branch/GPU test deltas were removed;
exact patch/module/APK/logs retained in originating chat work. The four-test
in-memory CPU specification remains as tests/native-specular-tile-demand.test.mjs,
not a production feature or performance result. Prior full-quality compact APK
was restored for reverse control. No common builder/default was changed.

Reverse A120 control: Direct122.574/Specular193.956ms, CPUencode4.765/
present317.963ms; SurfaceFlinger124intervals358.596771ms/2.78864753FPS.
Presentation remains the same as B; small Specular differences lie within these
sequential idle-animation samples and do not qualify a useful gain. Runtime
removal and restored phone close this bounded experiment. No further dispatch
candidates were started; next work needs a larger architectural cost target.
