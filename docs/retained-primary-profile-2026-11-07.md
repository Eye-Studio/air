# Isolated Retained Primary Profile

## Question And Admission

The current detailed retained measurements cover Specular only. They are not
whole-frame evidence and cannot rule out expensive primary terrain tracing.
This diagnostic runs literal current `traceMain` over the exact historical
scene bytes in currentbedb AIRSPC, with independent outputs. No game code or
ordinary shader behavior changes. No live browser URL-policy workaround.

`tools/retained-primary-stage.mjs` assembles the shared current dry single-v3
trace with CURRENT_SPECULAR_PARAMS. Current source SHA cfd6712d...ee6b78 is
also pinned by `native/src/bin/primary-replay.rs`. Exact496B camera uniforms,
scene resources and sampler are retained, not rebuilt from native FrameState.
Mono788x559/offset0 needs ONE99x70x1 dispatch; twelve Specular tiles are wrong.

Four independently allocated outputs use write-only group1 bindings0..3,
RGBA32F hit0 plus three RGBA16F planes. Captured GBuffer resources remain
unchanged historical references, NOT authenticated outputs of current trace:
later character raster overlays may differ. Shading, atmosphere composite,
physics and presentation are not executed, so no FPS conversion is valid.

The existing captured-resource helpers are extracted byte-for-byte into
`native/src/bin/specular-replay/resources.rs`, shared by both QA binaries.
Capture admission/descriptor/range checks remain in capture_io; no fake stages,
relaxed capture schema, duplicated scene renderer or new production ABI.

## Predeclared Observation Protocol

Only one serialized hidden owned6GiB/120s/4GiB-free/256MiB-output job may run.
Keep driver, TDR, clocks, security and counter policy unchanged. Use native
Vulkan hardware, validation ON/debug OFF, no legacy compiler fallback.

Require source/Naga/host build checks, then full-view poisoned outputs:
omitted dispatch must leave every channel nonfinite; eight real dispatches
must write finite channels and reproduce all four hashes exactly. Store raw
ticks/native timestamp period and every sample. Discard the first TWO real
draws only for the declared descriptive median; preserve them in the report.
No automatic retry/warmup/source variant is justified by an inconvenient result.

Byte differences against the historical GBuffer are reported, not hidden or
waived as parity. A finite exact repeat is not proof of correct camera/material
semantics or current-browser equality. Zero/equal timestamp intervals are not
evidence of free work. This is an observation, not an optimization admission.
If a matched Specular control is later run, its original strict browser/native
mismatch stays a failure and component timings must not be summed into FPS.

The first purpose is to choose the next measured bottleneck. Ordinary scene,
visual/platform and the complete original goal acceptance remain open.

Resource-extraction regression control: rebuild Specular replay with the shared
owner, then use unchanged currentbedb/Vulkan/optimized8draws/0reheats under the
same guard. Require all eight outputs to retain original native SHA6b935978...
and zero nonfinite words. The460 historical browser halfword differences and
strict exit1 must remain visible, not waived. This checks within-backend image
identity only; no performance gain or matching clocks is inferred.

## Terminal Hardware Observation

Primary child9364 exited0/11.605s, clean6GiB owned guard. RTX3060Ti/Vulkan,
current trace sourcecfd6712d, pipeline creation1934.8544ms. Omission retains
1,761,968 nonfinite words in EACH plane; all eight real full-view dispatches
produce finite, identical output hashes. Raw outputs and historical reference
planes are retained, not just a summary. Historical word differences are
426878/16556/6/0; they are NOT converted into browser/current-Primary parity.

All native GPU intervals are measurable (period1ns):1.993760,2.273440,2.624896,
2.835392,3.104128,3.609760,3.900864,4.260704ms. Declared descriptive median after
discarding two is3.356944ms, but every sample increases; post-hoc split medians
drift37.58%. No steady cost, cross-component ranking or speedup is established.
Do not retry warmups or change clocks. A contiguous GPU batch without CPU
readback/hash work between draws is a distinct next measurement method, not
an already accepted remedy or proof of the cause of this trend.

The albedo readback also establishes a crucial scope limit: retained camera
looks DOWN at house and spheres, not along the ground toward the horizon.
Its low primary cost cannot rule out expensive primary terrain in the user's
problematic ground view. Next representative work needs an explicit controlled
low-camera view (same source, documented uniform changes), not an invented
claim that primary tracing is universally cheap.

Shared-owner regression child22856 exited1/8.616s CLEAN, as required by the old
strict browser comparison. Eight rebuilt Specular images are byte-identical to
the retained native controlSHA6b935978..., nonfinite0/browser differences460.
The original native/browser strict failure remains open. Its18ms observations
are not summed with this differently scheduled Primary series into FPS.

Artifacts: `docs/evidence/retained-primary-profile-20261107/`, hash manifest,
two owned guards, raw reports/ticks/logs, four actual and four historical
planes, source sidecar and explicitly ALBEDO-only preview. Tests regenerate
the shared source and decode the raw planes/differences/omission poison. Native
checks: Specular31unit tests, Primary19; focused Node29pass/0skip/0fail.
No game/production shader change or deployment is made in this diagnostic step.

## Atmosphere Follow-Up Contract

No ordinary active Atmosphere route can be reconstructed from these buffers
alone: adaptive-aerial requested/enabled/prepared/coverage state was not captured.
An explicit canonical Atmosphere diagnostic may still be useful. It must use
`atmosphereMain`,8x8, whole99x70 dispatch and preserve scalar/noncooperative,
primarySkyDeferred=false ownership. Group1:0..3 are historical read-only
GBuffers; group1:9 is read-only color; group1:5 is a NEW independent RGBA16F
output. Never alias input/output or reuse the Specular tile schedule.

Captured Specular OUTPUT is not restored by the inputs-only `restore()` helper;
upload its retained bytes explicitly if selected. Document whether input color
is retained Specular output or a newly reproduced result, including its SHA.
Pre-Specular scratch is not automatically post-Glossy frame color. Do not call
this explicit workload the frame's authenticated adaptive/canonical route.
