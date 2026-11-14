# Pipeline API Phase Telemetry

## Fixed-clock follow-up

Actual `evidence/rocket-ui-recheck-20261114/fixed-clock-compiling.json` and
`fixed-clock-core-ready.json` retain UTC13:00:00.000Z/rate0 while the same
operation28 progresses pending to fulfilled. DirectMain87397chars completed
63831.4ms; core ready, reflections compiling, detailed point-pair relief queued.
Peak active builds1/rejected0. The fixed-clock runtime evidence test checks this.
This is not cold-cache attribution, completed startup or final-frame acceptance.

Read-only specialist review confirms zero initial local light does not remove
the compiled closure: Rocket admits lineLighting for live exhaust. Existing
demand-variant effective-frame policy suppresses pending lights, so using it
alone would violate immediate first-exhaust illumination. Do not promote demand
suppression as a startup fix. No new shader candidate was activated.

`rhi/webgpu-pipeline-cache.js` accepts observeCompilation=false and an injectable
clock. Opt-in snapshots add compilationPhases with at most128 API operation
records and dropped count. Records identify createShaderModule,
getCompilationInfo and createComputePipelineAsync separately, with source
character count, pipeline entry point where available, status and timestamps.
They do not contain WGSL text. Detached frozen snapshots cannot change owners.

These are host-observed API intervals, not isolated compiler CPU, driver time or
GPU duration. A fulfilled getCompilationInfo operation may return diagnostics
that subsequently reject the build. API fulfillment does not imply a valid
shader. Clock exceptions/nonfinite/backward values produce timingError and null
times without changing actual compilation. Ring eviction does not reinsert an
old record when a pending operation settles. Logs are bounded diagnostics, not
a complete causal trace; module records do not identify every shared consumer.

Default execution does not call the telemetry clock or add snapshot fields.
Exact cache keys, shared promises, admission guards, retired-device handling,
resource ownership and eviction policy are unchanged.

`rhi/webgpu-device-session.js` enables this only with unique
framePerf=1&compilePhasePerf=1 on loopback. Menu creation still acquires no GPU.
Browser scene diagnostics include the device-session snapshot. Existing ready
Rocket tab was NOT reloaded and does not gain instrumentation retroactively.
The initial implementation had no actual API-phase capture; see the later
ordinary-browser observation below. No startup improvement or FPS fix is claimed.

47CPU/mock checks pass across pipeline phase/host policy, pipeline cache,
device session, actual Pro assembly cache and post cache tests. Reproduce with
`node --test tests/pipeline-compilation-phases.test.mjs tests/pipeline-compilation-phase-host.test.mjs tests/webgpu-pipeline-cache.test.mjs tests/webgpu-device-session.test.mjs tests/pro-session-pipeline-cache.test.mjs tests/post-session-pipeline-cache.test.mjs`.

Independent CPU-only selection observation on the actual79632triangle/78cluster
forest (100warm,500measured) was median0.2143ms/P950.2991ms on this host. This
is not GPU/whole-frame acceptance; no micro-optimization followed because the
ordinary Rocket atmosphere is orders of magnitude more expensive.

## Actual Intermediate Browser Capture

`evidence/rocket-ui-recheck-20261114/current-source-api-phases-compiling.json`
was downloaded through the existing Rocket settings button at
2026-11-14T12:48:19.276Z. The download completed despite the browser automation
event wait timing out. Source HTTPS4196 had been restored after connection
refused; same user tab, compilePhasePerf enabled, no parallel GPU job.

One device/acquisition, cache activeBuilds1/peak1, rejected0, dropped0.
The28 recorded API operations include one pending pipeline. Examples:

| Source / entry | WGSL diagnostics receipt | Pipeline API receipt |
|---|---:|---:|
| 94704chars / traceMain | 299.1ms | 5444.7ms |
| 73073chars / directMain | 186.0ms | 13914.2ms |
| 64862chars / atmosphereMain | 12.9ms | 6792.5ms |
| 87397chars / directMain | 20.2ms | pending, no duration |

Module construction calls were0..0.3ms. This localizes the observed waiting
to pipeline API receipt rather than WGSL diagnostics receipt; it does NOT
isolate driver optimization, scheduling, browser IPC or GPU contention.
No cold-cache comparison or causal performance attribution follows.

Core/reflections still compiling, detailed relief queued for active-image,
schema3/single-point preview. GPU7.995ms is PREVIEW, not full-scene acceptance.
Browser control then lost its debugger binding and was stopped by URL-policy
confidence checks. No reload/retry was issued after that failure. Next action
is read-only recovery of the same tab and a later capture, not another build.

Follow-up `current-source-api-phases-core-ready.json` at12:50:51.407Z recovers
the SAME device/session without navigation. Operation28 (87397char Direct)
fulfilled after81786.5ms. Subsequent Direct pipelines completed10708.2/4022/
43.7ms; Glass108299char completed34847.9ms, Glass97277char7158.2ms; operation46
Glass85466char remained pending. Core is READY, detailed relief remains queued,
one active build/peak1/rejected0. UI console error read returned empty.

`rhi/webgpu-pro-pipelines.js` foregroundScope retains an entire active-image
family across awaits; compilerAdmission blocks background relief while that
family is pending. This explains the active-image waiting label, not a proven
deadlock. Do not remove the family guard without checking first-image priority,
publication completeness and shared compiler resource ordering. Current16.65ms
frame is schema3 without completed reflections/detail, not final all-feature FPS.

## Completed Same-Session Capture

`current-source-api-phases-ready.json` at13:09:24.441Z is the same uninterrupted
session: core/reflections/detail READY, schema4, no pending/rejected builds,
peakActiveBuilds1,109phase records/dropped0. Console error query returned empty.
37pipeline API intervals total1298093.4ms;36diagnostics intervals total1064.6ms.
Last recorded operation finished at page performance1310068.9ms (not a scene
click stopwatch). Longest pipeline receipt intervals: Glass82238chars175216.8ms,
Specular82073chars166852.9ms, Direct84169chars164647.1ms. Character count alone
does not establish why these compile slowly; common entry names do not identify
individual stage roles without matching their actual assembled source.

Ordinary render788x531/display1577x1063,scale2,mono/free,120samples: GPUmedian
36.306944ms/P9539.098778ms. Atmosphere about11.8ms, Direct7.3ms in the UI.
This is NOT a controlled improvement over the earlier231ms observation: Sun,
time, viewport height and host activity differ. No scene navigation/reload was
performed during these three captures; no parallel offscreen GPU job ran.
The screenshot/image and steady all-state performance gates remain open.

## Named Heavy Stages

The completed export also records named relief preparation intervals. API
operations76/94/106 each fit EXACTLY ONE complete preparation interval:

| Detailed stage | Source chars | Pipeline API ms |
|---|---:|---:|
| directLighting | 84169 | 164647.1 |
| glassLighting | 82238 | 175216.8 |
| specularLighting | 82073 | 166852.9 |

The evidence test authenticates unique interval containment. These are LOCAL
lighting, not Solar stages. Current shared factory independently reproduces
all three character counts with maxSpheres32, world/globalRelief true,
orbitalGeometry/primaryWater/dryWaterSource/cloudTransport false, lineLighting/
lineLightGeometry/proPrimarySkyMiss/reliefDirectionalBounds/
solarParentDirectionalBounds true, point-pair-v3-v4 and no single-point fusion.
No actual WGSL hash was exported, so matching lengths is supplementary evidence,
not cryptographic source identity.

Source path: splitLightingStage in ray-lighting-stage-builder.js cuts
shadeInternal before sunDir. Local retains headlampShadow and shadeLineLights;
ray-shadow-local.js and ray-line-lights.js both reach intersectGravityBody.
This identifies a common heavy dependency, NOT proven driver root cause.
Existing split-query and local-emitter candidates already have cost rejections:
rocket-specular-shadow-query-2026-11-11.md and
local-shadow-dead-code-2026-11-13.md link them. Do not repeat those unchanged
experiments or enable them solely from this startup attribution.
