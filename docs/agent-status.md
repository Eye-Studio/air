# Current Agent Handoff

## Goal And Live Work

Full original goal ACTIVE/incomplete: [platform-parity-goal.md](platform-parity-goal.md).
Browser Rocket/Earth3FPS, NVIDIA startup, ordinary orbital stars, native/mobile/
XR and other broad gates are NOT closed by frozen graphics fixtures.

Current work: candidateee4672b6a in `.air-agents/local-emitter-split-20261111`
(selectedc458); Codex Mill completed builder/newtests and CLOSED.
Explicit splitLocalEmitterStages for direct/specular: base -> headlamp -> line,
sameF32scratch, no ABI/bindings/quality reduction/default activation. Coordinator
compile harness/protocol: local-emitter-stage-split-2026-11-11.md.12CPUtests and
12actual WGSL Naga modules PASS. Base is now16..18KB vsold82KB, emitter72..75KB;
no startup/render acceptance yet. GPU session54857 TERMINAL0/owner27356/204.977s at
`.air-agents/local-emitter-compile-layout-fixed-gpu-20261111`, serial compile.
Canonical100.624s, new total86.976s (base.059/headlamp18.56/line68.36s):13.6%
serial compile improvement only. Still NOT second-scale startup or GPU output
acceptance; no activation/retry. Archive143838B/b30d4b32 retains both runs.
Current continuation execution session4080 at
`.air-agents/local-emitter-execution-gpu-20261111`: dry384B,64seedrecords,
10positive lamp/shadow/branch controls; exact complete-scratch comparison.
Recompilation is needed for actual execution, not a timing retry. Poll same
handle. No other owned GPU/worker jobs. Wet/direct/host cost still OPEN.
Initial owner29156 TERMINAL1/790ms failed
fixturelayout before any canonical pipeline; omitted production8storageTexture
request. Fresh owner uses SAMEproduction request, keeps8storageBuffers; do not
mistake setupfailure for shader failure or waiver. No browser mutation.
No Cursor paid retry. Previous quadrature candidatec42d1382e remains OFF in
`.air-agents/atmosphere-quadrature-reuse-20261111` (selectedc458 base).
Reuse12sample potentials for upperreserve and ledger; explicit build option,
default unchanged, no fewer samples/terrainqueries/bindings. traceBody=true
retains old unclipped reserve after review caught that edge.5tests/Naga dry+wet
PASS. Compare against delivered BUDGETED canonical, not old330ms.
See atmosphere-quadrature-reuse-2026-11-11.md. Both Codex workers CLOSED.
GPU session58744 TERMINAL0/owner12964/406.886s, output
`.air-agents/rocket-quadrature-reuse-rhi-gpu-20261111`, candidatec42d1382e.
Schema3 gates frozen in7082ffa53;10preflight/5postrun tests PASS. AllHDR/RGBA
exact, but5statesFAILwarmmax/spread/P95. Horizon88.80->87.49ms only~1.5%; NOT
admitted, no deploy/retry. Archive443673B/ad91c891. No owned jobs remain.
AIR_PIPELINE_TIMING+source regeneration identifies directLighting96.6s,
specularLighting102.7s and specularSolarLighting37.6s. Distinct required leaves,
not duplicate variants; tiny tile waits overlap them. Next split these actual
heavy source closures/demand correctly, not post-tile or quadrature variants.
Canonical is old BUDGETED WGSL, not unbudgeted330ms baseline. Cursor CLOSED.
Coordinator added QA AIR_PIPELINE_TIMING to record actual module/pipeline API
start/end rather than stage-label deltas;2mocktestsPASS, fullRHI use OPEN.
Standalone post tile owner29404 TERMINAL0/657ms: canonical~21/19ms compile,
runtime-bound variant72/37ms.24actualoutputpairs exact, no speedup claim/deploy.
Archive1310017B/2a8bd52a. See post-tile-startup-diagnosis-2026-11-11.md.

Remote sibling commit355e83811 (physical iOS/Android launches) fetched and
fast-forwarded into root after48c4b975e; preserve it in all future pushes.
Native/iOS/menu/device-loss/Android Lab shader rewrites and skills changed.
Do not publish old selectedc458 as if it contained these mobile changes.
Device evidence is in ios-device-first-launch/mobile-menu-frame-generation docs;
Android Lab~2-3FPS remains unaccepted performance, not full mobile parity.

Isolated GPU capture session32907 TERMINAL0/owner26008/451.380s for exact-zero candidate
0bf129bdd in `.air-agents/sky-zero-release-20261111` (selectedc458 base, NOT
mobile355). Output `.air-agents/rocket-sky-zero-inclusive-rhi-gpu-20261111`.
No owned GPU jobs remain. Frozen protocol/results:
sky-camera-zero-protocol-2026-11-11.md. Nine focused/archive tests PASS.
All HDR/images exact but NOT admitted: warm maxima1.1354/1.1241, canonical
spreads1.0514/1.0972, Sun0groundP95 1.1818. Sun0sky31.13->3.87ms yet critical
horizon88.67->89.19ms. Archive2410809B/11c5f500 retains both captures. No deploy.
Stop exact-zero/metadata qualification variants; target remaining horizon pass
or instrument per-pipeline startup (large core/post boundary gaps observed).
Earlier short exact-zero capture owner14844 TERMINAL0/420.229s had exact
HDR/images but three P95 failures; preserved, not waived by longer protocol.
Wegener completed candidate test adaptation/read-only critique and CLOSED;
no paid retry. Researchc2ee5c914/candidate0bf129bdd both pushed.

Earlier metadata Session15585 TERMINAL0, owner15584,
373.658s at `.air-agents/rocket-camera-solar-cost-fullframe-rhi-gpu-20261111`.
Metadata candidate v3defaultOFF: shared packed-frame cost policy bypasses all
added GPU work outside grazing Sun. All72HDR/RGBAexact,18disabled/6empty/12cached
pathsverified; all12median<=baseline. Sun0ground2.818->2.818ms, sky30.933->7.209,
horizon90.505->75.366ms. NOTadmitted: P95FAIL1.125view-ground/1.13125Sun10horizon,
bothcostOFF. A/A canonical spreads>5% elsewhere but doNOTreproduce failedtails;
no proof ofexternalnoise/no gatewaiver. Fullsuite3684/3602PASS/82skip/0fail54.285s.
Raw249776B/6c9ccc37 and earlier v1/v2 failures retained; see
camera-solar-metadata-2026-11-11.md. Stop metadata variants/unchangedGPU retries.
Longschema2 is prepared NOT executed; different population cannot waive failures.

Exact-zero candidate moves camera Sun OD after disk/glare coefficients,
skipping ONLY exact F32zero. No newpass/resource/cache. Original dirtydraft
`.air-agents/sky-zero-admission-20261111` is preserved; clean candidate above
is separately qualified. No production activation or native GPU acceptance yet.
Keep actualhorizon-Sun inputs; doNOTretry rejected actor-local root patch.

Latest published atmosphere admission: owner26760/terminal0, full-frame12state
ABBAAB allmedian/P95<=1.05PASS, allHDR/RGBAexact. Rootarchive1978f1cc.
Deploy43010008247 SUCCESS for de51440cd276b127984fb0a6c39c5a4c16b52df7;
public/LAN exact13files mirrored/verified, cleanCIapp.c733108ead.js. See
atmosphere-admission-delivery-2026-11-11.md. No duplicatepush/rerun/Telegramtest.
Remaininghorizon atmosphere~55.8ms dominates; exact-zero camera work is not a
complete100FPSfix. BrowserFPS/orbitimage/nativewindowremainOPEN.

Wegener `01a1ca0f-9f36-7aa2-a692-77a98d266bd9` CLOSED after v3 policy/owner tests and
read-only A/A analysis; no GPU. Prior metering branch
codex/empty-sky-meter bec372bf2 committed/pushed, selected b0d48d48c. Cursor paid provider
breaker remains closed after paid empty timeouts; no automatic retry.

## Current Candidates

Atmosphere: `.air-agents/atmosphere-bounded-queries-20261111`, branch
`codex/atmosphere-bounded-queries`, committed/pushed94a0c4166, defaultOFF.
Shared builder retains12extinction steps/terrain. Positive fixed-point ledger
skips only small radiometric contributions; conditional F32 reserve is NOT a
universal proof. Original candidate full suite3635/3603PASS/32skip/0fail
68.016s; Naga/assembly PASS. Numeric144case GPU owner9480PASS; initial2720FAILED.

FullRHI owner29100 terminal0/noerrors368.742s: all12same-frame HDR/finalRGBA
pairs exact.0deg ground330.039->2.818ms, horizon200.278->85.918ms. Sequentialsky
+5.297% FAILS5%all-framegate; do not waive/promote. Component owners6024/314.426s
and7792/327.224s FAILED valid sub-quantum timestamp intervals on noon sky and
-5deg ground respectively. Both terminal1, failed raw retained. Second owner DID
record paired0deg atmosphere327.090->.196608ms ground,171.246->52.232ms horizon.
Sky+~.003ms component cost is NOT whole-frame acceptance. Do not repeat same
component fixture; completed46461 fullframes supersede it:0degground336.658->
2.818ms,horizon200.933->93.979ms,sky30.933->30.999ms. Selectedde51440cd opts
ordinarydryEarth/Rocket in; native dryreliefexport loads SAMEbuilder/NagaPASS.
[Method/evidence](atmosphere-query-budget-2026-11-11.md) owns archive/limits.

Stars: `.air-agents/empty-sky-meter-20261111`, branchcodex/empty-sky-meter,
base5e5feb23b.32B ABI retained. Opt-in valid-dark markers distinguish all256
finite-dark samples from absent/all-invalid/partial-invalid data. Lit samples
ignore markers, preserving black-background exposure protection. No stellar
energy, adaptation speed, exposure ceiling or CPU heuristic change.
GPU owner25264 terminal0:24records/3policies/8casesPASS,3resources closed,
validation/device closed. Output `.air-agents/exposure-dark-empty-gpu-20261111`.
18focused/rawarchive/NagaPASS. Selected final integration suite3649/3638PASS/
11skip/0fail67.130s; assemblyPASS/CargoPASS24.44s(58existingwarnings). BuildPASS
159.3s with dirty50f712 provenance (QA only, NOT mirrored). CI rebuild must
useclean de51440cd (nowverifiedpublished). Ordinary orbital image/exposure OPEN.

[Stellar storage](stellar-storage-2026-11-11.md):3060Ti preserves half subnormals;
display max2/255 exposure1 vs17/255 exposure160. Initial stores RTZ/filter nearest
upward ties; failedRNE-only report preserved, separate strict offline PASS.
Tracked29044B ZIP SHA1611d97f. Fallback can targetexposure.244 in vacuum;
missing dark-empty readings provide a source mechanism, NOT actual-user-frame
proof. No starboost. Fresh metering can still be dominated by bright Earth.

## Release And Rejections

Root research branchcodex/packed-light-shadow-release. NEVER merge whole root
RHI/optics/native experiments into production. Selected checkout
`.air-agents/indirect-release-20261109`, branchcodex/forest-shadow-release-20261109,
Runtime de51440cd nowpublic/LAN; selectedHEAD mayhave docs-only deliverysuccessor.
Prior52cc1c2e5/Deploy42992128351 ownership-only release is superseded, notlost.
Do not redeploy unchanged or send network/Telegram test duplicates. Prior
previewe0dab0cef likewise historical/superseded. Fullgoal remainsACTIVE.

[Horizon-Sun baseline](rocket-horizon-sun-cost-2026-11-11.md): real1.7mterrain
clearance/v4fields,0degSun330.039ms/atmos326.959. Noon controls missed it.
Actor-local0b919b884 REJECTED:376.570ms/4changed horizonimages. Retain rejection;
do not re-enable/rerun unchanged. sky-zero-camera-admission draft NOT qualified.

Older research is linked evidence, NOT live instructions:
[character fullRHI](lab-character-specular-rhi-2026-11-11.md),
[portable query](rocket-specular-portable-flags-2026-11-11.md),
[primary tail](relief-primary-tail-rhi-2026-11-11.md),
[near-ground](rocket-near-ground-2026-11-11.md),
[source migration](rocket-source-migration-2026-11-11.md).
Query/primary/pair-preference candidates remain OFF where cost/image gates fail.

## Operational Constraints

BrowserUse absent; prior ComputerUse URL-policy stop must not be bypassed.
Do NOT control/close/reload/navigate user Chrome tabs. HTTPS4173 stays;
NODE_USE_SYSTEM_CA=1 uses existing Windows trust. No security/TLS bypass or
process flood. Exact staging; preserve unrelated work/artifacts. Canonical
skills/feature-map own reusable knowledge. Historical chronology:
[agent-status-history](agent-status-history-2026-11-11.md), NOT live-job evidence.
