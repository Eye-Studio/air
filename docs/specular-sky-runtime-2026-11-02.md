# Specular Sky Runtime: Cost Gate Rejected

## Implementation And Admission

Research branch codex/adaptive-sky-view-20261102, default OFF, not production.
Previous0dceb07f supplies the actual22case demand component. This successor
connects its current-frame counts to a fresh256x128RGBA16 angular atmosphere
producer and only Specular Solar sky consumption. No temporal reuse, no shared
litColor, no changed geometry/shadow/direct/surface-aerial formulas.

Shared shaders/webgpu/specular-sky-view.mjs reuses the historical angular warp,
pole/texel-centre mapping and canonical atmosphere integration. Consumer keeps
scratch0/tile1 and adds group2texture2/sampler3/uniform4. Its validity branch
requires admission1, generation>0 and completion0x534b5931; otherwise the
original unbounded integral runs. This is a filtered approximation, not exact
transport. It changes only getSkyColorInternal's atmosphere statement.

rhi/specular-sky-view.mjs prepares explicit producer/consumer layouts and the
shared classifier/finalizer, owns one texture per uniform view slot, rejects
stale bindings, and fences disposal. rhi/webgpu-pro-pipelines.js keeps optional
runtime per clear source bank. An unsupported/unprepared/cloud bank stays
canonical. rhi/webgpu-frame-targets.js encodes admission+producer after Trace,
before Specular; webgpu-glass-transport.js overrides only the Solar stage while
retaining tile-major order and original dynamic tile offsets on every stage.
rhi/webgpu.js owns submit/abort/retirement before borrowed resources disappear.

Browser QA requires exact loopback+framePerf+specularSkyView=1 and dry nonrocket
Earth. Prepare/toggle uses the existing explicit variant panel. Threshold
defaults65536 and remains UNCALIBRATED; local QA can override it. No new normal
settings or native scheduling/parity claim. Shared Node/WGSL source is portable,
but the native host does not own these runtime resources yet.

## Actual Same-Owner C/R/C

Same existing Chrome3/tab1570325110/HTTPS4173. Complete local build146.0s,
app4af1b8b75e/character6b646db47e/stylesbe87a848e6, dirty0dceb07f source.
Actual canonical and optional pipelines prepared, errors[]. The runtime bundle
PRECEDES later failure-only retry registration and the separately tested compiler
foreground ownership fix; those are not claimed GPU-executed by this receipt.

Fixed planet-shadows: seeded objects/camera/daylight, temporal/autoISO/handheld
OFF; single-point-v3; clear; aerial field OFF. All demanded core/reflections/
atmosphere ready. After preparation, same loaded owner toggled OFF/ON/OFF:
240submissions/120GPU timestamp samples each. Query truncationfalse. Query:
specularSkyView=1&specularSkyMinPixels=1 (force production for positive demand;
NOT the default/profitable admission threshold). No reload/random-scene ratio.

| GPU milliseconds | Control A | Candidate | Control C |
| --- | ---: | ---: | ---: |
| Whole encoder median |41.222144|46.333952|41.418752|
| Whole encoder P95 |51.9110656|56.8885248|52.5008896|
| Specular Solar median |8.650752|8.257536|8.650752|
| Sky texture producer median |absent|5.439488|absent|
| Demand classify median |absent|.065536|absent|

Predeclared5% whole-GPU improvement/2%P95 guard FAILS: candidate11.87..12.40%
slower. Producer plus classifier costs far more than the observed~.393ms Solar
reduction. At these inputs, eliminating this unbounded scattering integration
is not the major remaining Solar cost. No FPS claim from background RAF.
Spot clocks are saved separately, not locked-clock proof. Actual images saved
and inspected; no whole-HDR/day-night/moving/stereo quality acceptance claimed.
Those isolated observations1260/5001P3,1455/7001P0,750/810P5 are NOT aligned
continuous samples of the frozen120frame timing windows. Do not claim a
clock-controlled hardware ratio from them. The repeated controls/unaffected
passes and added producer cost fail promotion, not establish universal slowdown.

This per-admitted-frame full angular-table Specular method is CLOSED for cost.
Do not spend another unchanged run varying its name, threshold or texture size
and claim that skipping all production improves the original renderer. Actual
secondary demand/material/Solar callers need attribution before more work.
The old historical all-sky14.56%surface gain is a DIFFERENT implementation and
does not override this current measured rejection. No production promotion.

## Verification And Review

Factory eight tests include actual Naga producer/complete consumer validation.
Independent Leibniz added ten owner tests; coordinator added grouped/split
transport override tests and optional-bank/retry admission tests. Initial18
mock failures identified missing optional-owner fixture fields and frame guards
before topology validation; fixed and54affectedPASS/oneoptionalNaga skip.
Broad2898/2867PASS31skip0fail74.503s precedes the later two optional-retry tests
and compiler-priority regressions. Their focused runs pass separately; final
checkpoint receipt must state its own broad coverage. Assembly PASS.

Review's rejected outer-disposal-promise claim was not accepted: existing
webgpu.js already resets disposePromise after rejection, with retry tests.
Optional preparation rejection was genuinely latched; it now clears only that
failed attempt so another EXPLICIT request can retry. No automatic compilation
retry or paid-worker retry was added.

Raw reports/images/clocks/build/tests are docs/evidence/specular-sky-runtime-2026-11-02/.
No new server/tab/native GUI was started. Original full goal remains ACTIVE.
