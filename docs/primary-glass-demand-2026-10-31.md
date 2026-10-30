# Same-frame Primary Glass Tile Demand

## Scope
Shared WGSL candidate in research `menu-route-96812632`, NOT default browser/
native admission or a reported FPS/startup improvement. It preserves world
rings and secondary transport. Previous CPU coverage and marker-only stores
are not reimplemented; see primary-glass-demand-audit-2026-10-29.md and
primary-hit-coverage-2026-10-29.md for those already-completed findings.

## Implementation And Invariants
`shaders/webgpu/primary-glass-demand.mjs` exports configuration and shared
classifier/finalizer WGSL factories. It guards and copies actual canonical
`unpackHitFlags` verbatim from supplied production GBuffer source. Eligibility
uses metric hit0.w >=0 and Ring; Water additionally retains work when enabled.
Unknown/nonfinite/fractional data conservatively retains work before casts.
Known post-transport bits16/64 are not mistaken for transmission.

Configuration is48bytes, explicit target/view offset/extent, tile extent,
water capability and bounded tile count. Texture formats match production:
hit0 rgba32float, hit2 rgba16float. Classifier atomically sets one demand word
per current-view tile. Finalizer emits row-major packed12byte indirect triples,
not16byte vec3 array stride. Partial tiles get ceil(extent/8) workgroups.
Empty tiles get zero triples. No CPU readback or new consumer shader binding
is inherent to this method. Maximum65536tiles, tile size1..256, extents<=16384.

Caller MUST reset the entire demand buffer, produce the full classifier grid,
end that pass, run full finalizer, end it, then issue indirect consumers for
the SAME view/frame/config/resource generation and matching tile uniforms.
No previous-frame negative certificate exists. Invalid config generates poison
triples, not a safe fallback: host rejection before submission is mandatory;
never indirectly execute poison. Actual host enforcement is still unimplemented.

## Executed Evidence
8 focused tests pass, including actual Naga of both modules. Full research
suite2737total/2736pass/0fail/1skip,61.113s, exec63427 terminal0; log
`.air-agents/primary-glass-demand-full-tests.log`. This is not production
integration, shader/pipeline native execution or a performance result.

Actual Chrome RTX3060Ti compiled the real classifier/finalizer and executed
real `dispatchWorkgroupsIndirect` consumers.12controlled cases,26tiles each:
both water modes, two eye offsets, mixed flags/depth-zero boundary, unknowns,
empty/all-ring views, partial final tile, nonfinite depth. All10normal/seed/
recovery cases have zero discrepancies in argument triples AND marker invocation
counts. Omitted classifier and stale-without-reset each cause104 detected
discrepancies; reset recovery restores zero. GPU errors empty. No timestamp or
scene performance inference is made. Controlled input is NOT captured GBuffer.

Executed source SHA256:
- classifier77303ec4302038baa9dfccf40ec0ba955f4da9b33d8f7cd8e9c1fb9adbed2dc6
- finalizer9588321f9d0e7764e552434374655e0b3e405d57b30b56a0d5311419ba9b4f61

Reproduce using `node tools/stage-primary-glass-demand.mjs <existing-dist>`
and `/tests/primary-glass-demand-gpu.html` in the existing trusted loopback tab.
The stager does not start servers. Raw report/image in
`docs/evidence/planet-regression-isolation-2026-10-30/primary-glass-demand-gpu-*`.
The test destroys buffers/textures/device at completion. Tab returned to public
GROUND menu. One Codex specialist implemented the two shared source/test files;
coordinator reviewed and implemented/executed the GPU fixture. No paid Cursor
retry was made while its existing model-executor breaker remains active.

## Open Acceptance
RHI ownership/reset/generation/disposal, stereo sequencing and tile uniform
pairing remain OPEN. Audit all inactive color/packed-distance consumers before
skipping their producer; Specular source already selects litColor for ordinary
hits, but that fact alone is not a whole-render-graph proof. Actual captured
input omission/recovery, same-scene total cost including classifier/finalizer,
ordinary image, native scheduling and public delivery are still required.
This method alone does not shorten required pipeline compilation; solve startup
separately without moving a multi-minute stall to the first visible glass pixel.

## Browser Owner And Clean Candidate
Supersedes the source-only owner status above, not the open scene/native gates.
`rhi/primary-glass-demand.mjs` now owns immutable48B uniforms and separate
atomic/indirect buffers per view slot. Reset/classify/end/finalize/end precede
token-based indirect consumption. Tokens expire at finish/beginFrame/dispose;
same-frame slot/encoder reuse rejects. Plan extents, row-major tile ordering,
partial counts and device budgets are checked before allocation. Replacements
retain descriptors until the next frame; partial-allocation failures clean only
the new cohort. Borrowed target textures are never destroyed by this owner.

Pro pipeline preparation runs through the existing serial compiler/cache after
core readiness. It is outside cloud banks/catch-up. Default capability is OFF.
The QA app enables it only for loopback precision+framePerf+explicit flag1.
A local checkbox toggles the prepared owner without recompilation or shader/
quality changes; abort removes its UI. `env/browser/modules.mjs` registers the
ESM owner and separate `primary-glass-demand-qa.mjs` UI adapter.

Independent all-consumer audit found Specular-bypass atmosphere reads Glass
scratch unconditionally. Therefore `webgpu-frame-targets.js` admits skipping
ONLY the canonical trace/direct/Glass/Specular prefix, excluding explicit mid
plans. Specular initializes every pixel from litColor or the demanded Glass
result and preserves packed primary distance. Reflection-OFF/bypass retains
the original complete Glass path. No copied RGBA-alpha1 substitute was added.
`webgpu-glass-transport.js` keeps tile-major bindings/scratch reuse and selects
indirect triples only for unit-Z stage schedules; other graphs stay original.
An independent failure test exposed an acquired token not finished when
beginComputePass threw; moving acquisition/use under cleanup fixed it.

Actual owner GPU `?owner=1` also passes the same12controlled cases/controls,
errors0. Test readback explicitly adds COPY_SRC to owner indirect buffers;
production does not. This is resource/command correctness, NOT a timing gate.
Raw `primary-glass-demand-rhi-gpu-report.json`/`.jpg` are alongside the earlier
evidence. The underlying owner and shader source are not replaced by a mock.

Clean candidate7542aa556da947d6a8b24e0643b0b9c3323d4c84 is on
`codex/glass-demand-candidate-20261031`, child of actual maindfde135d.
2160non-asset files were checked against Git blobs (WindowsEOL normalized).
Unrelated research QA cleanup was deliberately NOT imported; app changes are
only the two local diagnostic hooks. ROOT normal HEAD/index remain untouched.

Clean full suite2493total/2492PASS/0fail/1skip/51.146s; web build113.6s,
dirtyfalse/app216e6ba8fa/character3fa968ca07; explicit assembly checkPASS;
offline native cargo check29.53s/52warningsPASS (not native owner scheduling).
The first clean run had a missing local dependency junction and an old test's
forwarding adjacency mismatch; dependency context and insertion order were
fixed, then the entire clean suite reran successfully. No old test was relaxed.

Exact clean HTML/bundles are staged at local
`/ground/glass-demand-runtime.html`; root build-info/assets were not replaced.
Same-tab real scene warmup/A-B cost/image acceptance is currently IN PROGRESS,
not already passed. Existing public runtime remains3ff, main dfde; candidate
branch push is NOT a deployment. Revalidate the live compiler before waiting
or considering any restart; do not rebuild unchanged source.

## Real Stage-depth Correction / Supersedes Unit-only Candidate
The actual warmed7542 scene exposed a missing acceptance condition: Glass
Lighting/Solar stages use Z3 in dry profiles and Z12 in full profiles. The
unit-only transport guard therefore always retained old dispatches. No A/B
was run and NO in-game acceleration is claimed for7542. Raw ready/compile
evidence is preserved as `glass-demand-unit-runtime-*`; it is superseded as
an optimization candidate, not a failed measured speed comparison.

Current shared config/finalizer supports1..8 ordered unique integer depth banks
in1..64. The48B uniform stays unchanged; factory/runtime/config must share the
same ordered list. Indirect layout is bank-major,12bytes per tile per bank.
Empty tiles retain zeroXYZ in every bank; active partial tiles retain exactXY
and that bank's real Z. Prepared browser runtime uses[1,3,12]. The owner checks
device Z limits and selects `(bank*tileCount+tileIndex)*12`; transport preserves
actual stage depths and only falls back for an unprepared bank.

Default[1] emitted finalizer9588321f and classifier77303ec4 remain byte-exact;
banked finalizer SHA256
61ed98e90a6a9e26e2811a74e46458846225fb7fa473b95fb85de187970db78c.
Actual banked owner GPU20controlled cases PASS/errors0, including eight real
Z3/Z12 patterns/misses/all-ring/partial cases.18normal/seed/recovery cases have
zero discrepancies; omission/stale controls still detect104 each. Evidence
`primary-glass-demand-banked-rhi-gpu-report.json` and screenshot. Not gameFPS.

Clean banked candidate4bd6bb394d23ada615887564b8f903f4826d612a updates only
the relevant nine source/test/fixture paths of7542.2160source blobs verified;
normal ROOT index/HEAD preserved. Clean suite2498total/2497PASS/0fail/1skip,
52.370s. Build is currently in progress, not accepted or deployed. Native host
does not schedule these stages; prior nativecheck belongs to7542 (native
inputs were not edited by the bank correction). Full same-document A/B and
ordinary/native quality/cost gates remain mandatory.

Banked build now TERMINAL PASS123.9s, dirtyfalse/appbd4f4a2099,
character8664bba87b.4bd6 pushed to the same candidate branch. Exact HTML/bundles
staged locally, current same-tab real warmup is LIVE. No A/B or new deployment
yet. Additional research `primary-glass-real-stages.test.mjs` has8PASS across
all six actual manifest profiles, proving real prepared[1,3,12] admission and
that the old[1] mutant falls back without falsely counting as optimization.
It is not part of the frozen2497-pass clean suite/build source yet.

## Completed Earth Same-document Cost Gate
The 4bd6 banked candidate completed OFF/ON/OFF on RTX3060Ti in one fixed
Earth QA view. Each mode submitted240frames and retained120 complete GPU
samples, with no skipped/background/upload frames, timestamp truncation or
runtime errors. Actual classifier/finalizer labels exist only in ON, proving
this is not the unit-only fallback. All figures below are milliseconds.

| Mode | Whole GPU median | Glass median |
| --- | ---: | ---: |
| OFF | 46.989312 | 3.080192 |
| ON | 44.957696 | 0.589824 |
| Reverse OFF | 47.251456 | 3.080192 |

Whole GPU includes classifier0.065536ms, finalizer0ms (timestamp quantization,
not zero actual cost), indirect and all other frame work:4.32357..4.85437%
less time. Decoded display ROI(0,180,850,740),629000pixels/1887000RGB
components, has max0/mean0/changed0 for ON and reverseOFF against firstOFF.
Settings: ray tracing, CPU analytical shadows, reflections/reflection shadows
ON, glossyOFF, reflection distance140m, atmosphere100%, cloudsOFF; full relief
and four photo layers ready. Finite ON/reverseOFF late clocks show P0,
1905MHz graphics/7001MHz memory. Clocks are not locked/synchronized; firstOFF
capture does not cover all retained samples. The reverse control reproduces
baseline. This is not a foreground FPS claim or a startup improvement.

Authoritative raw evidence and combined scope:
`docs/evidence/planet-regression-isolation-2026-10-30/glass-demand-bank-scene-summary.json`
and its `glass-demand-bank-{off,on,reverse}-*` reports/images/clocks.
The inherited coarse beige floor/spheres/house view is not final ordinary
Earth art or terrain/photo quality acceptance. Menu exit removed both diagnostic
controls and returned normally. Do not repeat this completed Earth pair without
a material source/view delta. Active Orbit/ordinary images and cost, relevant
feature-toggle regressions, native scheduling, default admission and public
delivery remain OPEN. Candidate is still defaultOFF and not deployed.

## Completed Active-ring Orbit Gate / Universal Admission Rejected
Same clean4bd6, same-document orbit-inside OFF/ON/OFF,240submittedframes and
120completeGPU samples per mode, visible/focused, no skipped frames/truncation
or runtime errors. WholeGPU medians33.030144/33.980416/33.161216ms; Glass
28.835840/29.425664/28.901376ms. ON classifier0.262144ms, finalizer below
timestamp resolution; whole-frame includes all overhead. ON is2.47..2.88%
slower than the two controls. Finite clocks are recorded, not locked or
synchronized. This is not a foreground FPS measurement.

DisplayROI(200,180,650,850),552500pixels/1657500RGB components, is exact
for both ON and reverseOFF against firstOFF. Actual visible glass tube/ribs
were inspected; diagnostic view culls the character, so this does not establish
ordinary gameplay/character placement quality. Atmosphere100%, cloudsOFF,
ray tracing, analytical CPU shadows, reflections/reflection shadowsON,
glossyOFF, reflection distance140m; four NASA photo layers ready.

Actual reflectionOFF transition was separately exercised after the ON/OFF
sequence, for240frames per admissionOFF/ON mode. Both profiles omit Specular
AND classifier/finalizer, retain full Glass, and have exact same displayROI.
Thus the passthrough guard works on this real GPU transition, not only mocks.
No timing comparison is claimed for that guard check. Reflection settings
were restored, admission disabled, menu exit removed both diagnostic controls.

Evidence: `glass-demand-orbit-scene-summary.json`, its raw OFF/ON/OFF reports,
images/clocks/settings, `glass-demand-orbit-reflections-off-admission-*-burst.json`
and `glass-demand-orbit-guard-image-comparison.json`, in the same evidence dir.
Raw console capture includes replayed previous-document entries stamped at
23:34:04UTC; do NOT sum those as current compilation. Actual current entries
show GlassPrepare70.276s, GlassSolar102.368s, SpecularSolar97.405s. Startup
remains unacceptable and is NOT improved by this runtime demand classifier.

Decision: universal/default admission is REJECTED. Keep defaultOFF; the
Earth4.3..4.9% gain cannot justify the active-ring regression. Do not repeat
these two completed view pairs unchanged, redeploy unchanged instrumentation,
or use a scene-name switch as a universal performance policy. A genuinely
different cost-admission method would need its own complete-cost gate; none
is implemented/accepted here. Ordinary/native/default/public gates remain open.

Independent bounded Codex review found no additional supported-plan incorrect
skip, but identified resize/feature/view transition gates. Research host tests
now add successive ON/SpecularOFF/disabled/ON and odd515x131 resize/retirement
regressions; coordinator reran19hosttestsPASS. These are mocked contracts,
not device-loss, stereo, moving-character or native GPU acceptance. Frozen
clean4bd6 source/build is unchanged by these test-only additions.
