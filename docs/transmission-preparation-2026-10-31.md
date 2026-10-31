# Demand-driven Primary Transmission Preparation

## Material Delta And Status
This is preparation scheduling, NOT the rejected universal primary-Glass
classifier/indirect rendering admission. That earlier view pair gained4.3..4.9%
on fixed Earth but regressed active-ring Orbit2.5..2.9%; do not repeat it.
The current proposal lets ordinary Specular prepare without automatically
compiling expensive primary Glass, while preserving world/secondary geometry.
Research host/compiler scheduling and a production-shaped GPU observer are now
implemented behind an ordinary loopback opt-in. Controlled GPU checks pass.
No whole-scene startup saving, steady-frame cost, default/native acceptance or
deployment is established yet. See the integration evidence below.

## Implemented Components
- Shared manifest explicitly defines `transmissionFallback`; default orders
  unchanged. `ray-resolve-entry.js` writes every active-view fxScratch pixel
  from CURRENT litColor RGB and canonical packAtmosphereDistance(hit0.w).
  litColor alpha1 is NOT valid packed distance. It preserves active-view bounds,
  eye offsets and existing Glass bindings. Preview/resolve bytes unchanged.
- Selected leaf6657B, SHA256
  `260d556e9a56fbf35c85a38d745f01a6134e518dae41f345396ed90dff9ffb98`.
  RHI resource metadata maps it to Glass.8builder/layout/Naga tests PASS.
- `rhi/transmission-preparation.mjs` reuses the progressive-core publication
  owner rather than duplicating its compiler/abort/error state machine.
  Negative observations never mark ready, change rendering or authorize a
  skipped initialization. Positive/unknown requests latch one job; failures
  including falsey values stay explicit. Explicit retry drains the predecessor;
  only real-frame publication can expose readiness.7lifecycle tests PASS.
- Existing preview/source/host regressions were rerun alongside these:28PASS
  in the final focused combined invocation. Not a full-suite/build/GPU result.

## Safety / Required Integration
Fallback is intentionally TEMPORARILY OPAQUE for actual Ring/Water primary
pixels. It is not optical equivalence, final quality or an acceptable permanent
water mode. UI must say transmission pending/error until original Glass is
published. Ordinary pixels/misses retain initialized scratch color/distance;
SpecularOFF atmosphereGlass also requires full-view fallback stores.

Split compileReflectionPasses/hasReflectionPasses and RHI demand/promise/error
ownership; otherwise Glass is still warmed unconditionally and no startup
work is removed. Original Glass publishes atomically at a real frame boundary
across all eyes, invalidating temporal/framegen/exposure history.

Demand observation must use actual primary GBuffer BEFORE later character/
rigid rewrites, aggregate every eye/view and retain unknown/map errors as a
request for real Glass. The existing full-target mono manual readback is NOT
that owner. Use bounded classifier-only asynchronous readback, no finalizer or
indirect rendering; no per-frame GPU wait, backlog or borrowed-texture destroy.
Stop observation after original Glass readiness. A stale negative can affect
only preparation timing, never scratch initialization or a final-ready claim.

## Observer And Host Integration
Research source: `.air-agents/release-validation/menu-route-96812632`.
This path is not a clean release or provenance by its inherited Git HEAD.

- `rhi/transmission-demand-observer.mjs` prepares through the existing serial
  pipeline cache; owns one all-view sample with no backlog or per-frame wait.
  Each view is classified/copied after Trace ends, before character/rigid
  GBuffer rewrites. `presenter.js` supplies actual mono/stereo/compare count
  before beginFrame, not uniform-buffer capacity.
- `createPrimaryTransmissionObservationClassifierWGSL` in the shared demand
  source adds observation-only word0=2 after GPU configuration validation.
  The rendering-admission classifier/finalizer hashes remain unchanged.
  Independent queue poison before each readback makes omitted/invalid sampled
  encoders and stale negative copies unknown-positive, never a false miss.
  Missing eyes, maps, limits or timeout request original Glass conservatively.
  Callback exceptions reject after mapping cleanup, not silently disappear.
- `webgpu-pro-pipelines.js` separates lazy primary Glass from reflection
  readiness; compiles full-view scratch fallback with canonical core, including
  SpecularOFF atmosphereGlass. Actual Glass publication is real-frame owned;
  requested Glass participates in cloud-bank catch-up and active-bank guards.
- `webgpu.js` samples at most ten times/second while unrequested and idle;
  forces a real upstream packet for required sampling/publication. Readback
  follows successful submission without await. Submission/refit failure aborts
  the sample; disposal drains observations before target/device destruction.
- `exposure-meter.mjs` generation invalidation rejects pending pre-publication
  samples without stalling. Ordinary metering remains enabled; Glass publication
  resets exposure evidence plus temporal/motion history before all eyes.
- `env/browser/transmission-status.mjs` labels pending/error output explicitly
  temporarily opaque, offers explicit retry and removes itself on scene abort.
  Research app opt-in: ordinary loopback + framePerf=1 +
  lazyPrimaryTransmission=1; precision QA and ordinary production stay unchanged.

### Evidence And Limits
Independent focused component run:33PASS, including actual Naga classifiers/
finalizers. Pipeline/default-hash/fallback/status run:19PASS. Additional
presenter/Trace hook/exposure-generation/old demand-host run:30PASS. These
overlap and must not be summed as unique test counts.

`tools/prepare-transmission-observer-gpu.mjs <served-dist/tests>` stages the
controlled `tests/transmission-observer-gpu.html` against exact shared sources.
Existing Chrome tab, trusted local HTTPS4173, actual WebGPU:12/12PASS,
GPU errors=[]; report and viewport screenshot are in
`docs/evidence/planet-regression-isolation-2026-10-30/transmission-observer-gpu.*`.
Cases include dry negative, Ring, Water OFF/ON, unknown flag, right eye,
outside-view poison, omitted classifier/encoder/copy, missing eye and recovery.
The tab log also contains two older FBX warnings from the preceding scene;
they are not new observer shader/GPU errors. Full-page screenshot timed out;
viewport capture succeeded. No screenshot timeout is hidden as a GPU result.

Classifier SHA256:
`be6adccc56e4ddd99c2f3209199e17d4c4be8e345b6d24c77f30a057e45eebe9`.
Observer SHA256 at controlled run:
`9c178ece543408061a0b81199bd3ec8f057fc080b23013510211823edd31c173`.

First research full-suite run:2840total/2827PASS/12FAIL/1skip,59.810s.
The12 failures expose extracted-method fixtures missing newly added closure
bindings; they are being updated with explicit ownership dependencies, not
removed. Do not cite this run as full-suite acceptance.

After fixture repairs, the same research suite completed with actual Naga:
2843total/2842PASS/0FAIL/1skip,56.751s, terminal exit0 (session84281).
Raw log `.air-agents/transmission-host-tests-v2.log`. New positive fixture
checks cover real-frame publication/exposure invalidation, refit retry abort
and observer/preparation draining before borrowed-resource destruction.
This remains a research-tree result, not a clean release or full-scene GPU gate.

Bounded independent source review found no further concrete integration defect;
it is not runtime acceptance. Next gates: repaired full suite, clean candidate,
ordinary visible-first-Ring publication/menu transitions, Earth compile-set/
HDR/image/whole-GPU cost and dense Orbit overhead. This does not make the
multi-minute original Glass compiler faster when Glass genuinely is needed.
Do not ship default-OFF tooling merely to count a deployment. Full goal unchanged.

## Frozen Clean Candidate
Revision `c2ce0f55462b4a6660dda8a61719f9bf0b27d022`, parent eb40,
2176nonasset blobs verified. Source:
`.air-agents/release-validation/lazy-transmission-main`.
Only scoped app/module hooks were added to the frozen baseline; unrelated
research camera-probe and QA-cleanup changes were not imported.
Clean actual-Naga suite:2565total/2564PASS/0FAIL/1skip,53.723s.
`node tools/build.mjs` against prepared assets succeeded118.6s with explicit
verified source revision, dirtyfalse; app997b1f3011, character93538753bb,
stylesbe87a848e6. Sequential shell session43333 TERMINAL0.
Separate local QA path `/ground/lazy-transmission-runtime.html`; five hashed
bundles staged without replacing root build-info/assets. HTML SHA256
`4f9ad35b5560a4eca06dcd2c99b8a628f231ab33ec49df22a06b5d960ad66850`.
Existing tab entered ordinary Earth at01:28:26.967UTC; full scene gates pending.
Same document produced the labelled preview, then canonical core-ready status;
DirectCompose ready01:30:24.923, Specular started01:30:25.246, no primary Glass
compile observed through SpecularSolarLighting start01:31:03.559.
Raw DOM/log/images `lazy-transmission-{preview,core-ready}-*`. This is not a
cold A/B, first-present timing, final image or foreground-FPS measurement.
Automated RAF remains ~1Hz even with visible/focused flags; do not call it
renderer throughput. Candidate and research checkpoint20c073a4 were pushed,
not merged to main and not production-deployed.

### Ordinary Earth Loading And Menu Witness
The same canonical document reached requested reflections=ready/idle/idle and
atmosphere=ready. SpecularSolarLighting took97.321s; SpecularCompose finished
01:32:40.927UTC. Current-document events contain no primary Glass compile;
transmission remains explicitly unrequested, not falsely ready. This proves
the observed compile-set separation, not that future primary Ring/Water
publication is correct or that the observer produced a current negative.
No per-sample host observation telemetry was exposed in this candidate.
Raw Chrome logs retain previous-document history, including older camera-probe
Glass compilation. The first checkpoint guard correctly rejected counting the
mixed log as one run. `lazy-transmission-compile-set.json` scopes events to
start01:28:26.967UTC and the exact candidate bundle; raw history is preserved.

Ready image has a very dark scene and bright arcs; final Earth quality is NOT
accepted and the cause is not established by this capture. Settings were
inspected without changing lighting values. No claim of improved FPS: automated
RAF is still about1Hz and GPU clocks/workload differ from fixed-view evidence.
Full request-completion timings must not be compared as a cold A/B against the
older497s public run. Original needed-Glass compiler duration is unchanged.

Exited via the normal menu; new preview/transmission panels removed,
`lazy-transmission-menu-errors.json` is []. Ready DOM/log/image and menu
captures have prefixes `lazy-transmission-earth-ready-*` and
`lazy-transmission-menu-*` in the same evidence directory. No compiler or
game scene is left running; device retirement timing is not separately exposed.
Next gates remain daytime/HDR/image diagnosis, visible-first-Ring publication,
moving/stereo transitions and whole-scene performance before any promotion.

### Ordinary Visible-first-Ring Witness
Same existing trusted HTTPS4173 tab, frozen c2ce application, ordinary Orbit
entered2026-10-31T03:06:38.226Z. No precision QA camera, no source rebuild or
page restart while the compiler ran. Five top-level hashed bundles and the
specific game HTML independently match the frozen clean dist. Destination
root build-info is NOT provenance; unhashed assets/services are not frozen.
Structured cohort/stage receipt: `lazy-transmission-orbit-cohort-and-stages.json`
in the same evidence directory, alongside raw logs/images/DOM/run metadata.

Observed sequence in one document: labelled geometry-only preview, canonical
core ready with explicitly opaque-pending transmission, automatically requested
original Glass, then `Преломления готовы` and a transparent view of Earth/stars
through the torus. Actual submitted-frame probe at serial186:440492pixels,
426106Ring/primaryGlass, unknown0, Water0; min2.291739m/max211.317108m.
This proves a genuinely visible-Ring case, not an empty-space negative sample.
The request status and completed Glass compiler are observed; per-sample
observer telemetry still is not exposed in this candidate.

Pipeline observations (not cold A/B or first-present timing): trace11.265s,
preview0.016s, output0.124s; DirectCompose ready03:08:36.187Z;
GlassPrepare70.423s, GlassExpand10.921s, GlassLighting27.937s,
GlassSolarLighting105.463s, GlassCompose29.206s ending03:14:59.039Z.
SpecularSolarLighting100.264s. Needed-Glass compilation is STILL unacceptably
slow; early preview does not solve it. The final image changes from an opaque
shell to transmitted Earth/stars, but is not general art/HDR/optics acceptance.
Automated RAF~1Hz, unlocked clocks and mixed rolling GPU windows: NO FPS gain
or scene throughput acceptance inferred from HUD or these images.

Normal Menu exit passed. New status/probe panels removed, scoped errors=[];
two FBX import warnings predate scene entry and remain in raw history. Session
lease1/device1 released03:16:53.681Z with22entries/0hits/22misses/pending0.
The document retains its cached device (`retired:false`); do not claim hardware
device destruction. No game frame/compiler remains active in menu.

The visible-first-Ring MONO publication/menu gate is now observed, not a
default/public/native/stereo/moving-view or final performance acceptance.
Research-only status localization now passes the document language into
`attachProgressiveCoreStatus`; RU pending/prepared/error/ready labels preserve
the preview-vs-final distinction.30focused related tests PASS. It was NOT in
the running frozen c2ce bundle and has not been built/deployed as a new cohort.
