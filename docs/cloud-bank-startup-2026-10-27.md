# Scene Cloud Capability And One Compiler Queue

## Implementation

Ordinary browser initialization in `env/browser/app.js` now selects the initial
`cloudTransport` capability from actual requested cloud settings and opts into
strict boolean `lazyCloudTransport`. Clouds are OFF by ordinary default. The
explicit RHI API remains full-capability/non-lazy by default; static false
still rejects incompatible ON before mutating a frame.

`rhi/webgpu-pro-pipelines.js` owns two private banks of pipelines, successful
compiler promises and transport graphs. All leaf jobs use ONE compilerTail,
including optional clear reflections/DOF and cloud upgrades. Family recursion
captures its bank, so publication cannot redirect an old family's children.
Scene/pro/continuation bind-group layouts and pipeline layout identities are
shared, not recreated. A cloud graph with a different continuation byte stride
is rejected. No shaders, passes, binding ABI or WGSL equations were rewritten.

ON compiles the full bank while the clear bank continues rendering. The target
catches up with core AND every currently requested/completed optional pass;
publication rechecks newly added demand. No half-prepared family is exposed.
OFF pauses unstarted target jobs; an already-submitted pipeline drains and can
be reused on later ON. Failure, including falsey rejection, latches until an
explicit OFF/ON. Repeated enabled frames do not automatically retry. Once full
is published, later OFF uses its disabled uniforms without another compilation.

RHI publishes only in `beginFrame`, after topology admission and before an
encoder exists, and only on a REAL scene frame. Generated-only/repeated frames
must postpone publication: the presenter already captured its own skip flag.
The publication frame resets frameAlpha/motion blur;
the app observes the new capability once and resets host accumulation/sample
count/camera state on the following frame as well. Otherwise a Path solver
could retain its old sample-count weighting even after RHI reset its textures.
During pending/error state
only the frame's cloudLayer property is replaced by an effective-OFF clone;
the game's requested settings object is never mutated. All views in that frame
therefore share the same bank and uniform state. Existing relief transaction
bind groups and continuation buffers remain usable.

Cooperative clear-air profiles require the legacy `atmosphereClouds` pipeline
before cloud bank publication. Initial full-capability cooperative profiles
also include it in core readiness, so they cannot start with cloud transport
and a cloud-free atmospheric compositor. Its failure rejects construction.
Ordinary cooperative mode is still diagnostic-only; native defaults unchanged.

`stopCompilation()` closes admission, drains both banks and the upgrade promise
before RHI destroys resources/device. WebGPU cannot cancel an already-submitted
driver compilation; OFF/dispose do not pretend otherwise.

## Requested Versus Effective UI

`index.html#cloudTransportStatus`, the app's lightweight frame updater and
`engine/settings-locale.js` distinguish OFF, draining current work, requested/
preparing, actual active and failed/retry. Russian/English follow the existing
language owner; detailed error is retained in title/status. No extra timer,
browser tab, GPU device or native window is created for this status.

## Verification

`tests/scene-primary-transmission.test.mjs` runs the real factory against
controlled GPU ports: private prepared banks, single compiler concurrency,
OFF/ON drain/reuse, sticky falsey errors, optional demand after readiness,
two-bank disposal, stride mutation and cooperative initial/upgrade readiness.
`tests/cloud-bank-rhi.test.mjs` executes real beginFrame admission: game-object
ownership, pending clear rendering, publish-before-encoder, optical history,
generated-only frame deferral, static rejection and localized truthful status.
These prove host/lifecycle behavior, not an image or driver performance.

First full Node/Naga run after fixture updates:2120total/2119pass/1skip/0fail,
53.560s. Subsequent real-frame publication and eager cooperative fixes pass
focused29tests. Final full results recorded after execution. Assembly passes;
ordinary/default full shader bytes remain the existing source, not a new fast
shader implementation. Earlier clear-source Naga and actual pipeline costs are
in `docs/cloud-capability-2026-10-27.md`; do NOT rerun completed comparisons.

Independent Codex Parfit source review confirmed the generated-frame bug and
found initial-full cooperative readiness gap; both fixed with regressions.
Agent made no edits/runtime claims and was closed. Cursor5e6824e6 timed out
181.124s/exit1/no changes; no paid retry or completed review claim.

## Open Acceptance

Real browser OFF/ON/OFF, pending reflection overlap, all-view/relief resources,
actual scene image, startup time, foreground GPU/FPS, native host integration
and public delivery still require evidence. A source-byte reduction or a
passing mock queue is not any of those. Known clear DirectPrepare86s from the
previous experiment is itself still unacceptable: this step must not be
marketed as universal one-second compilation or the complete goal.

Final full Node/Naga after both review fixes:2121total/2120pass/1skip/0fail,
53.236s. Native offline gl-native checkPASS8.10s/52existing warnings; this is
not native runtime consumption of the new browser bank owner. Final web build
PASS124.2s, dirtybase8f0a0989:app.3a8b91434c.js/character.984065b045.js/
styles.be87a848e6.css. No clean production release is claimed: unrelated Swiss
candidate/dependency files remain uncommitted. Runtime results follow below.

Subsequent host sample-count reset passed the full suite again:
2121total/2120pass/1skip/0fail56.536s. Latest built package PASS128.1s,
built2026-10-27T19:50:25.971Z, same dirty base8f0a0989:
app.0c5c54c808.js / character.984065b045.js / styles.be87a848e6.css.
Trusted HTTPS build-info matches. This supersedes the previous3a8b package for
normal runtime; Lab driver-bank gate below was run before this host-only reset.

## Actual Browser Lab Bank Gate

Existing Chrome tab1570324445, same trusted local HTTPS4173, final build above,
`qa=lab-front&framePerf=1&gpuPassPerf=1`: first image rendered, real actor/material
visible, source clear-bank core trace288ms/directPrepare155ms/resolve13ms/
output147ms (not whole-startup/FPS). Actual settings checkbox ON visibly showed
preparing while frame counters continued; later status became active. OFF
became OFF; subsequent ON stayed active and added ZERO compiler log messages.
Console errors[] throughout captured runs. Full AX results and150entry actual
console capture are in `docs/evidence/cloud-bank-startup-2026-10-27/`:
`lab-requested.txt`, `lab-off.txt`, `lab-reuse.txt`, `lab-logs.json`.

This verifies real production pipeline-bank admission/publication/resource reuse
and continued driver dispatch, NOT visible planetary cloud scattering: the Lab
has no planet/cloud volume. Automation RAF was~1004ms despite visible/focus true;
mixed GPU medians~50ms and transient UI FPS are NOT controlled foreground
performance. Default divisor2/upscalerON/temporal50%/motion35%/DOFOFF/frameGenOFF.
Closed settings and used existing menu button; no Chrome/native restart.

Then started ONE ordinary planetary fallback/migration attempt in the same tab:
`qa=planet-shadows&pointBootstrap=defer&spawnLat=55.74&spawnLon=37.62&framePerf=1&gpuPassPerf=1`.
It uses the actual new clear default, not a second repeat of the rejected full
cloud compile comparison. Follow this same attempt; do not start duplicates.

QA clarification: `boot()` deliberately AWAITS reflection warmup when precisionQA
is true; normal entry does not. This fixed-view attempt reached core readiness,
but then waited316.4s in reflection warmup with RAF0. Actual captured clear core:
trace10258ms, DirectPrepare69504ms, atmosphere17071ms. GlassPrepare156047ms,
expand10056ms and lighting25862ms remained expensive. Raw multi-navigation logs
and full AX: `planet-qa-logs.json`, `planet-qa-warmup.txt`. Filter by timestamps:
Lab and planetary phases share the source bundle URL. These uncontrolled costs
are NOT normal first-frame latency, a measured3x speedup or satisfactory startup.
The explicit QA wait was NOT removed/weakened to make an image gate pass.

Deliberately exited that QA scene through its menu after capturing the separate
cost gate, rather than restarting a comparison merely because observation timed
out. Next check is a DIFFERENT gate: normal `scene=earth` entry without QA's
full-reflection barrier. Do not use its partial-ready image as full-quality/FPS
acceptance. Clear/full shader tests, all original goal gates and scope remain.

## Actual Normal Planet First Image

Same tab, latest0c5c54c808 package, normal entry (NO qa):
`scene=earth&spawnLat=55.74&spawnLon=37.62&geoLat=55.74&geoLon=37.62&geoHeight=4500&geoSun=1&framePerf=1&gpuPassPerf=1`.
Image rendered while reflection readiness remained compiling. GLO30 actor
terrain/16/3481/548 and Jolt129.4m/waits0, atmosphere ready,2ESA source10m/LOD12
layers and NASA parent under nodata, errors[]. Saved raw full AX, image and
console: `planet-normal-ready.txt`, `planet-normal.png`, `planet-normal-logs.json`.
This shows actual Moscow city/river imagery on the planetary material, not a
floating terrain plane. Image remains SOFT and is not visually quality accepted.

Actual core timestamps (normal host, no reflection barrier): trace10096ms,
DirectPrepare69814ms, atmosphere16817ms, directLighting23439ms,
directSolarVisibility18564ms, directSolarLighting6375ms; glass compilation began
after base readiness. These costs remain UNACCEPTABLE, not seconds-long startup.
Counter144+frames proves live rendering, not a complete reflected image.

Partial-ready median GPU93..101ms with RAF~1004ms is not controlled/full-ready
performance. Separate nvidia-smi observation: RTX3060Ti/P5/570MHz/8%/26.58W.
No extrapolation to boost clocks/100FPS is justified. Do not present UI1FPS as
maximum throughput or claim performance passed. The same normal scene is left
running for the next full-ready check; do NOT start another duplicate device.

Follow-up reached base reflections=ready/glossy=idle/indirect=idle, errors[].
`planet-normal-followup.txt`, `planet-full-base.png` and
`planet-full-base-logs.json` retain the actual ready image/log. Source
SpecularSolarLighting alone cost169165ms, compose49ms. That is the next concrete
compiler bottleneck, NOT a newly failed cloud-bank transition. Current scene
is still live with the same view; no further base compiler is known pending.
Full-base rolling timings still use throttled RAF and uncontrolled clocks,
so neither quality nor foreground FPS nor the whole goal is accepted.

Source routing for next work: manifest Specular has Prepare/Expand/Lighting/
SolarLighting/Compose, but no solar-visibility stage. Existing
`ray-lighting-stage-builder.js:splitSolarVisibility` only accepts Direct and
hard-checks DirectContinuationLeaf stride160/solarVisibility offset140. Inspect
the actual secondary record ABI before proposing a shared splitter; do not
blindly copy those offsets or rerun completed header/dynamic-loop experiments.

Retaining two banks costs additional driver memory. No persistent binary
pipeline cache or cross-bank equal-source sharing is claimed. OFF after full
publication keeps full capability with disabled cloud uniforms; it does not
switch back to a smaller compiled bank. All original world/physics/game/water/
native/VR/optics requirements remain active.
