# Source-Owned World Query Error Producer

## Method

`engine/terrain/relief-world-query.mjs` consumes a current actual upload record
from `EngineReliefWorldFrame`. `evaluate` requires a finite local query position
and explicit positionErrorM (an absolute bound on EACH component, not a claim
about how a ray was generated). It mirrors the active production
`globalReliefRadialAltitude`, `globalReliefDirection` and `globalReliefLatLon`
functions in `shaders/webgpu/global-relief.js`.

Interval operations propagate input uncertainty and host-to-packed geometry
differences through the cancellation-resistant radial formula, normalization,
latitude and circular longitude. The engineering profile expands operations
by 16 binary32 units plus a normal-minimum allowance. The square of an interval
crossing zero has lower bound zero; division through the tiny/zero domain is
unsupported. This is preparation/diagnostic CPU work, not per-pixel CPU work.

`evaluateRay` first propagates explicit origin, direction and parameter errors
through `origin + direction * parameter`, including arithmetic expansion. It
does not assume a unit direction; its speed bound and ray-parameter units are
explicit. Original inputs are copied, not retained or frozen. New frames,
slot overwrites, data/shader publication or retirement reject old query owners.

## Intrinsic And Caller Limits

[WGSL accuracy rules](https://www.w3.org/TR/2026/CRD-WGSL-20261026/#accuracy-of-concrete-expressions)
give conditional atan2 accuracy; axes/subnormal inputs can have unbounded
error. The model returns unsupported when the longitude argument intervals
cross either relevant axis. Longitude comparison is circular at the dateline.
The asin absolute allowance is an engineering floor here: its inherited
alternative can be worse. The profile is NOT a proof covering all legal WGSL
reassociations, inherited intrinsic errors or backend compiler transformations.

Every result keeps gpuErrorCertified, rootAdmitted and runtimeAdmitted false.
Unknown is never a zero error. Upstream reflection/refraction/bias/solver input
errors must still be supplied explicitly. This does not certify point-frame
projection, height sampling, field/root conditioning or competing geometry.
This new module is not imported by the ordinary game and changes no shaders,
production packets, canonical contact/Jolt fields or rendering defaults.

## Evidence

Independent Codex specialist: exact active arithmetic/caller-domain audit,
23 tests including 540 rounded-F32 field samples and 512 ray-position samples,
plus bounded module review with no actionable defects. Coordinator rerun of
six affected suites: 51 pass, zero fail/skip/TODO, 2100.5626 ms. Existing full
suite result for predecessor895d2f3a is separate, not reattributed to this patch.

`tools/stage-relief-world-query-qa.mjs <NEW-absolute-directory>` copies private
QA sources and extracts the EXACT three production WGSL functions, then
records source/extraction/shader hashes. No server or browser is started by
the tool. `tests/relief-world-query-gpu.html` executes the real GPU pipeline,
poisons outputs before dispatch and verifies a completion word per record.

Existing Chrome tab on trusted local HTTPS4173, accepted ray fixture:
48 cases, 46 compared and 2 correctly unsupported axes; no uncaptured GPU
errors. Earth and Moon radii, six geographic positions including dateline and
near-polar views, heights2.125m/2km/200km/1000km, nonunit/signed ray parameters,
origins of order10million metres and cancellation to local coordinates.
Largest observed radial difference1.09544215342612m; broadest allowance
162.434505446814m. These are synthetic numeric-domain values, not visible
terrain displacement or a universal accuracy certificate.

Negative control omitting the ray-position arithmetic allowance fails22 of46
actual GPU radial comparisons. This proves that camera upload quantization
alone misses a real error source. A separate direct-position fixture passed
46 records/2unsupported, largest observed radial difference.14584209164604545m.
The first24case draft failed its coverage-count guard, not its numeric tests;
the expanded48case fixture passed without weakening that guard.

GPU module SHA25624e9aaad0792ac7ab4ddef7d3cb70585fc6e2e54f867053c5478ebc7b0d81ba9.
Production extraction SHA2563ba51e34dbd5ec6dfe6d1e0cd35dd0e775c57c85d3e07366eec01e6157f6b43e.
Final QA shader SHA256259626c292b40055f7648489dbb2d0ca6fb714d65e2d017ccc24f64d3370a149.

## Next Real Integration

Bind the owned selected LOD field to the actual published source generation
and query owner; compose the actual radial/coordinate uncertainty, height
allowance and SAME-field slope in a bounded first-crossing caller. Preserve
explicit unknown fallback and competition/domain caps. Then compare actual
roots and whole images, continuous camera movement and total frame cost.
Do not replay the already passed sampler, normal or this arithmetic gate as
new performance progress. No FPS, native parity, HMD or public rollout claim.

Ordinary LAN/public runtime remains faa980c0; all QA staging is private.
