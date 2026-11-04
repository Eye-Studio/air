# Selected-Field LOD GPU Tracing

## Material Difference

This is NOT the rejected whole-field prefix wrapper. It traces the selected
coarse height field INSIDE the outer shell and uses the slope of that same
field. Geometry is deliberately approximate within the owned LOD residual;
it is not a bit-exact replacement of canonical contact/point terrain.

`engine/terrain/fine-relief-lod-trace-packet.mjs` exports the unchanged disabled
v5 sampling bytes plus a separate owned 16-F32 experiment config. Layout:
version/radius/minHeight/maxHeight, slope/minRadius/level/globalResidual,
eight reserved zeros. Height/radial/error bounds round outward, radius must be
exact F32, and tangent slope rescales to the widened rounded radial domain.
Exports are cached, immutable and defensively copied. Admission flags false.

`shaders/webgpu/fine-relief-lod-trace.mjs` is binding-free and requires existing
world accessors. It reuses EXACT stable radial/direction/geographic and shell
functions from current shader factories, not a second hand-maintained world
formula. It validates the packet once, then uses an explicitly prevalidated
height sampler. `headerValidated` defaults false, preserving all previous
sampling outputs. Config and source are caller-owned immutable dispatch inputs.

Status0 unsupported,1 hit,2 miss,3 exhausted. Unsupported/exhausted require
canonical fallback; they are never silently misses. Tracing admits exterior
rays only, bounds progress by the inner sphere, and uses the existing
overrelaxation/retry pattern. Hit tolerance uses physical distance t*speed.
An F32 successor encloses the outer-radius sum; uncertain tangent/endpoint
domains request fallback. A broad line-distance guard distinguishes robust
misses from the old [-1,-1] shell sentinel. These guards are engineering policy,
not universal WGSL arithmetic/first-root certification.

`ray-intersections.js` now registers in window OR module/globalThis hosts.
Generated WGSL for ordinary, global-relief and absent-world modes is byte exact
against b1fd156af. Pinned SHA tests cover all three. No active shader bank,
binding, source packet, renderer default or normal implementation changed.

## Independent Work And Review

Plato owned only packet/config +6 tests, then reviewed the shader read-only.
Found two real defects: inward-rounded outer radius and parameter-dependent
hit tolerance. Both were fixed before final GPU acceptance. Coordinator also
added robust empty-line misses and actual tangent/miss GPU witnesses. No extra
paid Cursor retry or unsupervised recursive work.

Full suite3170tests/3136pass/34skip/0fail,150582.516ms. Final scoped11tests pass
in659.4522ms, including aligned host/shader radius limits100000..2^40. Existing
pro-pass assembly also passes; that is not a new Naga/native runtime check.
The full suite overlaps the last diagnostic shader branch edit; final shader
is independently compiled/executed in the GPU gate below. Native app/HMD and
ordinary web build were not run for this isolated candidate.

## Actual GPU Gate

Reproduce with `node tools/stage-fine-relief-lod-trace-qa.mjs <NEW-absolute-directory>`
and serve using the existing trusted HTTPS server. Source is the verified ETOPO
Alpine window from `loadReliefLodSource`. A separate F64 .75-safe-step oracle
uses the actual CPU selected field and its own trace loop, no GPU marcher.
The scene is radius6371000m, height2000000m, authored optical70deg, viewport720.
1089 unique directions, speeds.5/1/2, repeated16times for17424 records/dispatch.

Final existing Chrome tab: four levels0/1/5/10 each matched CPU root masks and
depths within max(.3,4e-6*abs(expected parameter)); every dispatch was poisoned
and completion/readback checked, including timed dispatches. Nine near-tangent
rays returned unsupported and six robust outward/missing lines returned miss.
No uncaptured GPU errors. This is numeric component validation, NOT a rendered
scene, normal/shading, moving-view transition or full-frame cost gate.

Tracked report: docs/evidence/selected-lod-trace-gpu-20261104.json.
Canonical534240 field evaluations, selected L0=449440, L1=326896,
L5=266192, L10=255408. L1 saves38.811% field evaluations on this workload.
Its global height-error projection estimate is.39655px at the fixture camera;
L5/L10 estimates1.3447/2.5206px exceed the.9px screening threshold and were NOT
timed as qualified display levels. This scalar is not whole-image acceptance.
Depth errors/deltas are ray PARAMETER units, not metres for nonunit directions.

Diagnostic L1 A/B/A medians .720896/.327680/.720896ms (nine rounds). These do
NOT meet the predeclared minimum2ms dispatch duration for a qualified timing
claim; previous drafts also had control drift. Do not infer an FPS percentage,
retime unchanged only to obtain a passing number, or treat compile observations
as a promise across GPUs. Final observed canonical/selected creation39.2/349ms
is not a portable cold-start guarantee. GPU query count is the verified gain.

## Remaining Real Gates

Next compare actual normals/HDR/silhouettes and continuous selected-level
transitions. Then integrate an explicit source/bank contract preserving point/
dual source priority, canonical actor/contact/Jolt fields and fallback domains.
Only after that measure ordinary full-frame cost and portable/native behavior.
The current separate experiment config is not yet a production binding ABI.
No ordinary runtime or public deployment occurred; full project goal is active.
