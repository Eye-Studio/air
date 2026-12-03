---
name: air-light-transport
description: "Implement or debug lighting, real character shadows, analytic area-light visibility, reflections, refraction, intersections, and ray/path transport in Eye-Studio/air WGSL shaders."
---

# Air Light Transport

Finite-atmosphere admission: ../../docs/atmosphere-admission-release-2026-11-11.md.
Shared query-budget builder/default1e-4 used by ordinary dryrelief Earth/Rocket
and native world-dry-relief export; RHIAPI remainsdefault0. Twelve extinction
steps/terrain/directshadows unchanged. Conditional F32 reserve is NOT universal
proof. Actual12state fullframeABBAAB median/P95PASS, rawHDR/finalframesexact;
0degground336.658->2.818ms, horizon200.933->93.979ms. Notbrowser100FPS/nativeGPU.
Use app optout atmosphereQueryBudget=0; preserve cloud/water/orbit/QA admission.

Native Everest `27.98,86.925`, DX12/DXC, 640x400 Ray, exposure 4:
reflection-ready DirectPrepare 4.14-4.34 ms versus solar visibility
0.46-0.48 ms and solar lighting 0.64-0.65 ms (summed tile medians).
The compiled QA DirectPrepare handles primary misses through the bounded
sky integrator; moving sky to Atmosphere is not itself a net saving.
`tests/native-primary-sky-admission.test.mjs` now covers the fine-relief
profile in its assembler A/B, independently of native runtime timing.
Rejected DirectPrepare-only regional slope trial: same DX12 release binary,
same Everest pose and reflection-ready windows, with/without the optional
fine-packet slope tail. Prepare medians 4.249/4.430 ms reference versus
4.228/4.398 ms candidate; total Direct 5.746/5.784 vs 5.571/5.763 ms.
Naga and isolated assembler ownership passed, but the stage had no material
gain. The Direct flag was removed; the separate atmosphere QA remains.
Everest budget-off release control (separate build, same DX12 pose and
settings): Prepare 6.863/6.877 ms, total Direct 8.267/8.305 ms. The previous
budget-on reference was 4.249/4.430 ms Prepare and 5.746/5.784 ms Direct.
The bounded primary-miss path pays for its unoccluded prepass in this pose;
removing it wholesale is not a speedup. This does not isolate prepass cost
or prove image equivalence. If caching its per-step terms, preserve ordered
F32 accumulation and the budget charges, then check HDR and register cost.
Rejected per-ray potential cache (up to twelve `vec3f` terms and one validity
mask, unchanged integration/charge order by construction). Everest DX12
separate-build control: Prepare 4.435/4.668 ms vs 4.249/4.430 ms; total
Direct 5.945/6.188 ms vs 5.746/5.784 ms. Assembler ownership and Naga passed;
no gain and no HDR claim, so the trial code was removed. Hardware counters
were not collected: do not infer spills or a precise regression magnitude.
Primary sky budget default gate FAILED on RTX 3060 Ti Vulkan. Separate
builds differ only in `AIR_QA_PRIMARY_SKY_BUDGET`; local atmosphere slope
remains at its fine-profile default in both. At the buried horizon with sun
+15 degrees, control and candidate primary-hit bytes were identical, but
baseline HDR and the -8-degree turns at 0.25/4 exceeded the `1e-4` absolute
RGB gate (`tools/compare-etopo-hdr.mjs --gate`). Respectively 7/1/1 pixels
failed; maxima 0.001953125/0.000244140625/0.00390625. The +8-degree turns
passed. Do not promote the current primary-miss approximation unchanged;
rare half-float crossings matter to this strict gate even at low exposure.
Direct-only local slope with full, unbudgeted sky at `22.499,179.999`,
DX12 same release, reflection-ready: 22.692/22.662 ms without the tail
vs 22.199/22.227 ms with it. Atmosphere slope was disabled in both arms
and Atmosphere stayed near 8.77 ms. The roughly 2% Direct difference
does not justify a separate variant; the trial code was removed.

Primary budget bug: ../../docs/primary-terrain-budget-discovery-2026-11-11.md.
Budget exhaustion is incomplete work, not a proven miss. Actual larger scalar
control diagnoses516old misses; defaultOFF directional candidate restores512,
still misses4. Speed gate passes, fidelity gates FAIL: do not activate unchanged.
Next explicit completion/rare continuation; no quality downgrade/globalbudget bump.

Detailed terrain runtime: ../../docs/global-support-runtime-release-2026-11-11.md.
Single shared global-support-step ESM, positive-exterior mixedfield bound only;
preserve overlap/retry/tolerances. Default only fused dryclearv3. Rocket now uses
schema specialization, padcontacts unchanged. Runtime9d98a68ad public/LAN exact
CI bytes verified, Deploy42901197427 success. Frozen core12-14%gain is NOT the
user's Rocket3FPS resolution; ordinary-view/FPS/Metal gates remain open.

Current Solar work: ../../docs/current-solar-work-2026-11-10.md. Tools-only
actualv3 counters preserve84physical buffers. Two volume roots at350,273 and
412,251 reach1024steps; rootstate/returnclass stillmissing. No budgetcuts,
cost-from-counts inference or cross-secondary-origin camera caching. Not FPS.

Rejected daytime shell prefix: ../../docs/solar-shell-demand-rejected-2026-11-10.md.
Canonical-shell prevalidation bypass retaining resident terrain was17-18%slower
in paired realv3 cores. CLOSED/tools-only; no wrapper/padding/naming retry or
runtime/deployment change. Research84df5f40b retains rawtimings/source/tests.

Zero-source scalar runtime: ../../docs/sunless-runtime-integration-2026-11-10.md.
One shared browser/native source policy preserves extinction and skips solar
subrays only at zero actual power.12selected modules equal GPU-qualified source;
selected full suite and Cargo pass.3eefe06a5/Deploy42887288803 SUCCESS; public/LAN
trusted bytes verified. Whole-game/daytime/Metal/image acceptance remains open;
cooperative/prepared producers unchanged. No repeat deploy or Telegram tests.

RGB runtime: ../../docs/atmosphere-rgb-integration-2026-11-10.md. Shared browser/
native provider carries local scatter/transmission, no extra integral/buffer.
Late-raster consumer paired; standalone segment vec4 ABI unchanged. Selected
actual scalar/cooperative sky +217late pixels GPU qualified. Original user
image, Metal and whole-game FPS open.
Runtimef082bd9aa/Deploy42877683784 SUCCESS; strictpublic/LANdelivery verified.
No repeat deployment. GPU proof is controlled, not the user's original image.

Disabled Sun: ../../docs/solar-source-toggle-2026-11-10.md. Browser/native packet
adapters zero power when enable<=0.5, preserving authored power and extinction.
No WGSL/ABI/new passes; actual scalar/resolved/cooperative GPU controls pass.
Not a Sun-enabled sunrise/day-stars fix; publication/image gates separate.
Runtime37dbc9045/Deploy42869910978 SUCCESS; public/LAN trusted bytes verified.
No repeated deployment; chromatic background extinction still needs work.

Daylight stars: `../../docs/stellar-radiometry-2026-11-10.md`. Real hosts select
the shared radiometric-v2 source provider once; raw factory defaults exist for
historical proof replay only. Stellar energy uses shared solar units, not a
Sun-disk or altitude mask. Actual scalar/resolved GPU sky checks retain night
stars while hiding day contrast; no extra pass/marcher. Procedural field and
polar PSF remain approximate, not an astronomical catalog.

Smoke low-Sun follow-up: ../../docs/rocket-smoke-air-2026-11-10.md.
Shared Rust8sample spherical source-air column with real density/thickness,
spectral Beer loss before smoke HG scattering. Legacy ABI unchanged; new paired
WASM binding required. Never fall back from smoke radiance to white albedo.
Actual isolated GPU before/after verified; NOT all-white astronaut/exposure,
ordinary screenshot, observer-path air or NVIDIA33% startup acceptance.

Lit persistent smoke/shared emitters: ../../docs/rocket-smoke-fuller-grass-2026-11-10.md.
Rust/WASM owns snapshot illumination; no authored white smoke radiance at night.
HG/finite-line source estimate +planet eclipse, Beer sphere-chord coverage.
90s profile coarsens at192kernels, never erases smoke on cutoff. Native dry-lit
profile and lamp packet adapter are source/CPU-qualified; actual native window
and general smoke occlusion/multiple scattering remain OPEN. Cold DirectLighting
compile failure is separate and is not fixed by the small plume pass.

Rocket night/ground lighting: ../../docs/rocket-exhaust-lighting-2026-11-10.md.
Browser finite nozzle emitters must be admitted at startup and packed before
scene capture, clipped above the surface and rebased in F64. Billboard emission
alone never lights ground. Deep-night rigid ambient is zero, with approximate
day/twilight fill only. Native ground source/profile and rigid local-light
reception remain OPEN; isolated line-integral GPU proof is not game/FPS proof.

Prepared fog rays: ../../docs/local-fog-prepared-2026-11-09.md. Shared WGSL
cached crossings/total and exact homogeneous core; eight scattering samples
and shadow quality retained. Actual HDR parity and isolated fog-pass timing,
not whole-game FPS. Selected native has no fog host; root native opts in.

Published forest cascades2ec0d4d02: ../../docs/forest-cascade-release-2026-11-09.md.
Actual producer/consumer controls plus independent HTTPS delivery. Not normal
browser/frame performance or native cascade/grass acceptance. Static maps still
contain only trees+ground, not animated character casters.

Forest near/far integration: ../../docs/forest-cascade-integration-2026-11-09.md.
All original indexed casters enter both maps; crop XY only, preserve full Z and
world frame. Optional224B/320B layouts keep default/native source unchanged.
Actual forest and character-owner GPU controls pass; fullgame FPS/native
integration/physical finite-Sun softness and incident diffuse fog light OPEN.

Forest optics/night: ../../docs/forest-optics-selected-2026-11-09.md.
Per-view medium transmission affects ONLY solar lens tints via16B group2;
default/native ABI unchanged. Actual output compilation and six lens controls
plus real night fog-owner controls pass. Vertical radius40->160m, no star hack.
NOT ordinary FPS/image/native parity, finite-disc visibility or surface fog GI.

Night floor removal: ../../docs/rounded-bark-and-night-light-2026-11-09.md.
Raster character no longer emits albedo*.015 or receives fixed Earth/orbit
ambient floors. Shared clear-air single-scatter boundary estimate vanishes in
deep night/vacuum/Sun-off. This is NOT occluded sky irradiance, local-fog
incident scattering or per-fragment character tree shadows; these remain open.

Forest selection: ../../docs/forest-shadow-selected-release-2026-11-09.md.
Actual indexed geometry depth/PCF for ground/trees and fog Sun source, notambient.
Late-only canonical atmosphere runs BEFORE local fog. Actual selected GPU and
3296NodePASS, no native/browser-image/FPS or analytic surface sky-GI acceptance.
Runtime9b49fbcd4/Deploy42643763954 SUCCESS/trusted HTTPS verified after receiver
scope repair.3297fullNodePASS; no ordinary browser or character-receiver claim.

Render-owned indirect serial: `../../docs/indirect-render-sample-tick-2026-11-09.md`.
Published38d29799d/Deploy42536138987 SUCCESS/trusted HTTPS verified. prevCamUp.w
word123 carries1..16777215,0time fallback. Same real-frame serial across views,
not simulation time/accumulation count. Four rays unchanged; full noise/FPS
acceptance remains OPEN. Rejected four-point net was NOT activated.

Atmospheric indirect release: `../../docs/indirect-selected-release-2026-11-09.md`.
Published75fc1a995/CI42532561213 SUCCESS. Secondary sky uses receiver origin;
physicalIndirect removes arbitrary suppression/boost/unoccluded fill. Keep Sun
demand guard physicalIndirect-only:52other stage outputs stay byte-identical.
Selected image still noisy; no scene-FPS/full-quality/native-parity acceptance.
Research sky cache/bounded/optics changes were not promoted.

Regional coarse elision: shaders/webgpu/regional-parent-elision.mjs through
shared registration/finalizeStageGraph. ONLY dry fused single-point-v3 Expand;
regionalParentElision:false is exact baseline. Other passes/ABI/detail unchanged.
Keep one fallback call site; exact weight1/normal fine skips unused coarse,
zero/subnormal/transition retain mix. Release d97584d12/CI42340552501 SUCCESS,
exact public HTTPS bytes verified. See
docs/regional-parent-elision-release-2026-11-07.md and its retained evidence.
VK~7.1%/DX~6.5% retained-component gain is NOT whole-scene FPS/browser parity.

Specular sky-call fusion shipped d582807f7: docs/sky-call-fusion-release-2026-11-06.md.
One shared Solar sky site, unchanged math/ABI; measured DXC gain27.3..27.6%,
Vk<1%component regression within5%gate, native images preserved. CI/public
HTTPS verified; not Chrome/Dawn startup or whole-sceneFPS acceptance.

Exact longitude-wrap guard is published in b58a9c823; receipt and public-byte
evidence: docs/relief-wrap-release-2026-11-06.md. Shared global-relief.js retains
the old nonnegative-remainder seam fallback, bypassing division for in-range/
one-period neighbors with an overflow-safe i32 guard. Retained component gain
Vk7.06..7.62%/DX12~6.52%, native images unchanged. Not whole-scene browser FPS
or startup acceptance. Do not substitute approximate trig/terrain/quality cuts.

Dry Specular Expand indexed-base candidate is REJECTED: actual heavy capture
A/B/A has no gain, despite native image identity. Do not repeat the3field load
rewrite based on Glass results. See docs/specular-indexed-base-2026-11-06.md.

Indexed dry Glass source now PUBLISHED53394b1bb /app4441f33124. Actual CI
42144684730SUCCESS and independent trustedHTTPS revision/bundles/UI PASS;
delivery receipt linked in docs/glass-indexed-storage-2026-11-06.md. Bounded
native fullGPU gains below do NOT establish browser/M4/FPS or cold startup.

Exact dry Glass indexed storage: docs/glass-indexed-storage-2026-11-06.md.
Expand/Local/Solar avoid full base-record copies; same leg count/index policy,
1104B ABI/Z3/optics. Independent pinned preceding-builder source oracle; wet
byte-identical. Real full Orbit A/B/A Vulkan18.489/17.011/18.647ms, DX12
15.998/15.442/16.124ms with all primary/HDR/input identities exact. Bounded
GPU cost gain, NOT browser/M4/FPS or cold-compile acceptance; delivery separate.

Native Orbit Glass attribution: docs/native-orbit-glass-cost-2026-11-06.md.
Prepare/Expand/Solar/Compose all costly, not Solar alone. Existing dry graph
already gates inactive records/Z3/indexed compose. 1104B record does not PROVE
bandwidth bottleneck. Keep scattering in any camera optical-depth optimization.
Follow-up zero-visible-sun camera optical-depth trial was implemented only
in native dry `glass-solar-lighting`, measured, and removed. On ordinary
Orbit DX12/DXC, Solar 3.560/3.564 ms vs earlier 3.598/3.607 ms, total Glass
about 11.26 vs 11.34 ms. Separate builds; no material win, no HDR claim.
Solar creation took 13.08 vs 9.17 s without cache control; no startup claim.
Current ordinary Orbit release (`4767689e9`), RTX 3060 Ti, 640x400 Ray,
reflection-ready, two 120-frame medians with `AIR_FRAME_PROFILE_GLASS=1`
and `AIR_FRAME_PROFILE_DIRECT` unset (Direct wins the detail slots if set).
Glass totals Vulkan 14.45/14.60 ms, DX12/DXC 11.34/11.35 ms. Largest stages:
Solar Vulkan 4.14/4.15, DX12 3.60/3.61; Prepare Vulkan 3.77/3.79,
DX12 2.87/2.88 ms. Expand 2.62/2.63 vs 1.87/1.87; Compose 2.69/2.70
vs 2.03/2.03. Earlier same-binary DX12 pipeline creation measured Solar
9.17 s and Prepare 5.14 s (driver cache not controlled). Prioritize the
Solar workload and compile graph, but retain Prepare as a separate target.

Local signed-monotone root059b5bee CLOSED: actual714rays/98calleraccepts but
180extra fields and component2.62%/3.29%slower. No parameter/fullscene retry.
Reconciled decision index now includes LATER4331fusedsky/c628demandquality/
7afpointtexture/74dbcorner failures and c2ee camera-only root prerequisites.
Do not follow older2fd source-candidate NEXT as unimplemented. Full source and
measurements linked in docs/renderer-candidate-decisions-2026-10-31.md.

Required-parent reuse96a2ba48: docs/point-parent-reuse-research-2026-11-03.md.
Tools-only explicit valid parent from same field invocation, lazy exact1 local
fallback.714actual tuples/roots exact, component1.54%/3.48% only; no default/
FPS claim or unchanged cold-scene retry. Every timed dispatch needs its OWN
poison/completion/root validation; warmup/final-only evidence is insufficient.

Shared parent elision candidate: docs/point-parent-elision-release-2026-11-03.md.
Pure point-parent-elision.mjs runs AFTER existing fusion/final pruning; exact
weight1 only, fractional/zero parent+mix unchanged. Internal manifest
pointParentElision=false or low-level {parentElision:false} preserves legacy.
No source/layout/solver/LOD change, same clear/dry/single-v3 fusion admission.
Independent legacy+research byte oracle and56final Naga modules pass; production
ordinary startup/movement/menu passed; public c11360f41/deploy41656713330 SUCCESS
with exact HTTPS bytes and menu checked. Not public FPS/quality acceptance.
Do not repeat accepted research gates.

Exact point-parent elision d5edacd01 research gate COMPLETE:
docs/ordinary-earth-cost-2026-11-03.md links receipt. At actual point weight1
current fused Field computes unused parent. Exact early return, fractional/zero
fallback unchanged.714real roots/fields +seven world fields/70+150FOV exact.
Fixed whole37.879808/33.357824/37.879808ms,11.94%lower vs BOTHcontrols/p95lower.
NEXT exact shared eligible finalization and production/ordinary/native/public
gates; no repeated research gates or QA-wrapper promotion. Public unchanged.

Finite-stagnation guard value gate: docs/ordinary-earth-cost-2026-11-03.md,
research028ce0854.1512actual ETOPO/Copernicus roots bitexact,76182calls per
variant/ZERO saved. No engine patch or cold guard-only scene run justified
without actual production stall evidence. Do not repeat synthetic savings.
Fine single atlas remainsv1(descriptor9), not necessarilyv2.

Rough reflection quad sampling CLOSED/no demonstrated savings:
`docs/rough-reflection-cost-2026-11-03.md`. Research5a88745ef is NOT main source.
Five-stage numeric/5omissions pass but wholeGPU34.668544/34.930688ms and slower
Solar compilation. No unchanged retry/loosened-guard rescue/default promotion.
FixedQA cost is not ordinary public FPS or startup; preserve that distinction.

Compact opaque Earth SSR trial CLOSED/COST REJECTED:
docs/screen-reflection-scene-2026-11-02.md. Quality passes fixed view, but
204/23782reuse gives38.404/44.466/38.240ms,15.8--16.3%slower. No default,
unchanged retry or march/resolution rescue. Implementation/QA lives only on
research0ba6644a; do not assume its source exists in main.

Proposed hybrid geometry contract (NOT implemented):
docs/specular-screen-geometry-contract-2026-11-02.md. Existing character SSR
math is reusable, but its late scene/focus snapshot creates a Specular cycle.
Use current primary G-buffer radial meters, real eye/jitter/origin projection,
secondary distance and conservative fallback. A screen crossing is approximate,
not proof of nearest world hit. Do NOT reuse primary litColor as generic
secondary radiance: shadow/cloud/water policies differ. Cover compact Expand
as well as generic; no default/FPS claim without real image/full-frame gates.

Clear dry Solar parent bounds: docs/solar-parent-release-2026-11-01.md.
Shared original guarded parent trace, no extra passes/resources/clones. The
ordinary owner snapshots eligibility; cloud/wet banks stay unchanged. Explicit
false retains baseline. Release tests pin measured Solar bytes for both line
settings and all non-Solar stages. Bounded GPU gain ~4..5%, NOT foreground FPS
or a startup fix; ordinary/public/native gameplay gates are separate.
Published77a41f30/deploy41290686910SUCCESS, exactHTTPS/menu verified. Local
ordinary core129.7s/reflections269.7s/aerialactive/errors0; not publicsceneFPS.

Nearest-body tools-only candidate: docs/nearest-body-hit-2026-10-30.md.
Actual full-feature profile isolates SpecularExpand18.678ms of66.322ms total.
Keep full Result/bodyDistance APIs; do not shorten the canonical solver endpoint
to the nearer hit. Candidate early rejection runs only after existing root/
bracket handling. Actual candidate66.093ms/Expand18.743ms gives no useful win;
NOT ACCEPTED. ROI2,016,000RGB exact/errors[]. Reverse test invalidated by the
old /tests route; fixed /ground harness still needs actual device/view checks.
Do not rerun this unchanged candidate as a fresh optimization.

Solar broadphase audit: docs/planet-solar-broadphase-audit-2026-10-30.md.
The scalar global-relief solver ALREADY rejects outside its composed maximum
shell before point/fine/global samples. Do not hoist that bound above explicit
terrain-patch traversal: binding16 patches have an independent enclosure.
No speedup was established; avoid repeating this unsafe coarse-only proposal.

Delivered f8a842fc: docs/primary-sky-release-f8a842fc-2026-10-30.md. CI and
actual HTTPS bundle/UI hashes pass; ordinary LOCAL Earth/Lab required-ready,
images/errors/menu checked; PUBLIC Earth pipelines ready/errors[]/frame saved,
but terrain visual correspondence FAILED acceptance (inspect primary-hit data).
Reflections checkbox was OFF during38->26ms QA:
never infer settings from pipeline-ready labels. Reflections-ON68ms includes
32ms whole specular group; not a finished FPS fix, native or public GPU proof.

Pro primary sky ownership: docs/pro-primary-sky-miss-2026-10-30.md. Shared
Direct-only helper consumes the SAME unbiased trace MISS, never a certificate
for the legacy2m-biased ray. Radius<=1 guards only the original query; no second
radiance call. Browser/native world profiles share WGSL; Lab/secondary/deferred
and non-Direct outputs unchanged. Actual fixed-scene GPU38.24->26.02ms/ROI exact;
ordinary/public/native gameplay and cold compilation remain separate gates.

Exact-zero solar guard: docs/solar-zero-visibility-2026-10-29.md. Canonical
shadeInternal guards only sunAtmosphereColor + solar addition when visibility
equals zero; night/city tail stays outside. No epsilon/early return/ray cut.
Actual GPU360cases/1890HDR components match old body exactly with finite
stubbed inputs; not scene geometry/FPS/native acceptance. DirectPrepare sky
quadrature remains the larger measured group; do not call this the whole fix.
Clean02c4910c passes2377Node/native-Naga/build plus ordinary LOCAL Earth
required-ready/menu/Lab-reflectionsON/image/errors[]. PublicDeploy40937480879
SUCCESS/exactHTTPS/publicLab image/allrequiredready/errors[]/menu pass.
Night actor brightness/FPS/cold compilation and native gameplay remain OPEN.

Monotone relief interval trial CLOSED/no demo promotion:
docs/relief-monotone-2026-10-29.md. Actual672v3GPU roots agree/maxError0,
but only15/30483trace samples saved (~0.049%); no total-frame win measured.
Initial general one-sided proposal has radial/tolerance/overrelax proof gaps;
narrow monotone candidate still lacks v4/inner-shell gates. Tools-only, default
sources unchanged; do not rerun/integrate it to solve demo EarthFPS.

Local terrain interval trial CLOSED/REJECTED: docs/local-terrain-cover-2026-10-29.md.
One-patch closed interval proof and actual GPU18160equal roots pass, but SAME
game OFF43.384832ms versusON43.974656ms gives no total-GPU win; Trace saves cost
while DirectPrepare adds it. Static2218500JPEG channels identical/errors[].
Host/index/manifest admission withdrawn; transform tools-only, no deployment.
Do not repeat this pair or claim FPS from root/search counts.

Shared raw body-query result: docs/scene-body-query-result-2026-10-29.md.
SceneTraceResult is LOCAL WGSL Hit+raw body distance; legacy APIs project Hit.
Glass transmission/reflection reuse that exact-origin result, including the
radius0.75 scene-MISS/positive-root counterexample. No new Hit/buffer ABI or
quality/settings change; browser/native sources shared. Actual GPU387cases/
23220exact fields/144saved queries and poison60differences/errors[] pass;
full-relief GlassPrepare152.701s->94.551s in one cache-uncontrolled pair.
Historical hashes stay pinned via strict mutation-tested inverse. Clean
Lab/Orbit/Earth image/menu and native check/Naga pass; public5e765b6e exact
HTTPS delivery and ordinary Earth full-ready image/errors/menu pass. Native
GPU parity and foreground frame-time gates remain OPEN; Earth FPS is not fixed.

Secondary glass MISS review: docs/glass-secondary-miss-review-2026-10-29.md.
For finite rays/radius>1, resolveSceneHit MISS already certifies no positive
body distance at the exact same secondary origin/direction. Generic deletion
is unsafe: radius0.75 counterexample is rejected by scene admission but hit by
scalar solver. Possible explicit large-body specialization, NOT implemented
or measured. Do not confuse this with rejected biased PRIMARY MISS shortcut.

Smooth solar optical-depth candidate:
docs/atmosphere-optical-depth-gpu-2026-10-29.md. Standalone256x64R32Float,
manual four-load interpolation, producer32B certificate and fail-closed canonical
consumer transform; geometry prefix unchanged/once, invalid domains/models keep
the original smooth tail. Actual GPU table246552comparisons/errors[] and source
mutation/Naga checks pass. Actual consumer770queries/10certificate modes pass,
including exact fallback and one geometry query; omitted producer control fails.
Production Specular compile100.386s baseline versus138.690s table: NO demo
promotion, pair terminal. Candidate lives in tools/candidates, not ordinary
shader discovery; do not repeat this pair or spend demo time on RHI integration.
This is NOT scene/image/FPS acceptance. Never interpolate blocked sentinels or
confuse128sample physical diagnostics with current4sample source policy.

Shared sky body-query reuse: docs/sky-body-query-reuse-2026-10-29.md.
Reuse getSkyColorInternal's exact bodyBlockRay via segment(rd,root,false),
retaining negative/unbounded and positive clipping semantics, quadrature and
ABI. Actual numeric GPU38cases/152bit-identical channels/36saved queries and
missing-clip control pass; external geometry controlled. Historical reflection
hashes remain pinned. Actual fixed-view local GPU56.2299->42.4673ms/24.48%,
same static ROI JPEG and trace/atmosphere costs; scoped errors[]. Not foreground
FPS or public performance. Startup still minutes; clean release/native/ordinary
view gates remain OPEN. Selective main13b75371/CI40817893763 SUCCESS and exact
public HTTPS delivery verified: docs/sky-body-root-release-2026-10-29.md.
Clean2267tests/Naga/numeric GPU pass; ordinary public startup is still pending.
No RHI/LUT/any-hit candidate was promoted; do not infer public FPS/native parity.
Primary SceneTrace MISS does not certify the sky's2m-biased view ray or DOF lens
origin. Popper's caller audit is in the same root-reuse reference; do not revive
that unproven shortcut as an exact optimization or confuse gbufHit1 with MISS.

New exact per-view solar data prototype: docs/sky-frame-producer-2026-10-28.md.
Derives camera transmission/visibility from canonical sky; camera betaM*.35,
negative depth and multiplication order preserved. GPU2304components exact,
36views/storage->uniform transition and omission/visibility mutants accepted;
external geometry/depth controlled, NOT production frame/native/FPS acceptance.
Browser diagnostic shared-manifest admission now exists; producer precedes all
cached consumers and is not repeated by late output. No native host/default
activation;55actual producer/clear+cloud modules pass native Naga validation.

New measured attribution: docs/planet-primary-sky-cost-2026-10-28.md.
Fixed Planet DirectPrepare27.07ms of~31.4ms; local.26/solar visibility2.42/
solar color1.64/compose.10. Primary MISS reaches full getPrimarySkyColor and
atmospheric geometry. Existing cooperativeAtmosphere opt-in completed its
same-window C trial: net slowdown61.5vs55.9ms, NOT promoted. Never repeat the
rejected trial or judge tiny prepare without total atmosphere/startup cost.

Exact any-hit candidate: docs/atmosphere-body-visibility-2026-10-28.md.
gravityBodyOccluded preserves global/sphere root masking and explicit-terrain
minimums; only unbounded atmosphere solar visibility uses it. Finite-light and
view-distance queries stay nearest-hit. Mock-root CPU/GPU equivalence and Naga
pass, ordinary terrain image/frame-cost/public acceptance still OPEN. Global
lower-height sphere alone does NOT certify explicit DEM-owned geometry.
Actual synthetic geometry extension now passes7072GPU rays through real global
roots/masks/triangle DDA, v1/v2 patches; poison/false-miss mutants reject. This
does not prove real GLO30 v3/v4/image/FPS. Same-origin public-bundle fixed-view
A/B is TERMINAL NO-WIN:55.71vs55.84ms, atmosphere10.55vs10.62. Static JPEG RGB
ROI1,121,955pixels identical. Do not rerun/relabel as a Planet-FPS fix. Direct
31.4ms stage profile COMPLETE. Cooperative C is also TERMINAL REJECTED:61.5ms
vs55.9, prepare.13 but atmosphere42.8. Do not repeat either completed trial.
SkyFrame host integration is next; QA warmup is not ordinary startup.

Public Planet slowdown evidence: docs/planet-public-slowdown-2026-10-28.md.
Full-ready public GPU group sample: atmosphere92.8/total125.4ms, trace5.28ms;
visible but unfocused, NOT a remote-device/foreground FPS measurement.
Twelve view samples repeat exact terrain solar visibility. Global relief and
explicit DEM patches coexist: sphere visibility shortcuts must preserve local
footprint ownership/valleys. No accepted runtime fix or culprit bisection yet.

Dry indexed-base candidate: docs/glass-indexed-base-2026-10-28.md.
Expand reads only its selected leg; local/solar read only legCount, not the
528B aggregate. ABI/math/store ownership unchanged. Vulkan numeric tile/reuse
fixture passes55,944channels; ordinary DX12 cost/reverse A2 remain OPEN.
Prior Expand-only trial was inconclusive; never promote this as a proven win
from source shape or numerical equivalence alone.

Next architectural research: docs/atmosphere-lut-direction-2026-10-28.md.
Primary Hillaire/Bruneton references; no runtime table implementation.
There is now a CPU-only diagnostic in tools/candidates with six tests: actual
GPU/resource/runtime implementation still absent. Keep interpolation error
separate from quadrature bias (one vertical4sample depth witness -28.6469%).
Separate smooth optical depth from terrain/body visibility, retain arbitrary
secondary origins and fallback integrator, and require a measured interpolation
error budget. Camera-only sky textures are not general Glass-ray solutions.

Disabled-cloud specialization: docs/cloud-capability-2026-10-27.md. Explicit
cloudTransport=false emits only the existing disabled-layer zero results; full
default math, clear air and terrain unchanged. RHI refuses an ON layer under
that capability. Ordinary lazy switching/image/FPS still open; don't drop clouds
silently or promote rejected header/dynamic-loop candidates from numeric gates.

Cooperative clear-air quadrature: docs/atmosphere-cooperative-2026-10-27.md.
Same12view/four-sun samples, physical equations and exact real72component GPU
control; parallel solar queries with ordered reduction. Final clear-air sky/
surface/glow compositor also passes108half components/three negative mutations.
Diagnostic browser path only; cloud performance/native/runtime/FPS remain open.

Rejected/OFF primary-sky ownership candidate: docs/primary-sky-ownership-2026-10-27.md.
Color equivalence passed but atmosphere213s FAILED cold-cost acceptance;
normal profiles restored byte-identical, internal experiment opt-in only.
Dry-world Pro only; getPrimarySkyColor physical source remains unchanged.
Its new atmosphere consumer must retain pre-glow half-float rounding and run
even when scattering is disabled. Secondary sky/water/Lab remain untouched.
Controlled GPU equivalence does not prove full sky optics or frame cost.

Primary atmospheric segment: docs/atmosphere-primary-segment-2026-10-27.md.
Only staged primary G-buffer opts into known endpoint, eliminating ONE repeated
view-body query, not12solar tests. Sky/DOF/secondary paths retain body clipping.
12actualGPU analytic/count controls,9equivalent bit-identical cases,1698Node/
15skip/Naga pass; image/FPS/startup remain separate. Preserve old emitter SHAs.

Planet scalar intersection: docs/planet-distance-query-2026-10-27.md. Distance
and normal-bearing relief queries use the identical certified root solver;
scalar body adapter preserves masking/local terrain priority without computing
global normals.4225actualGPU roots bit-identical;96assembled-body CPU calls.
No whole-frame performance claim. Ordinary dark house/bright actor still needs
consistent sky/interior transport; do not diagnose it as bad terrain from image.

Runtime08c4d702/public CI40412903483 now includes the clear-air convention
below. Exact HTTPS/bundles/data and actual public Himalaya HDR.720/Jolt/errors[]
verified; missing photos/soft image/background1FPS still fail full acceptance.

Clear-air relative solar units: docs/solar-energy-2026-10-27.md. Retain primary
white Lambert reference.06I, derive irradiance pi*.06I for normalized phase
transport; secondary diffuse now same.06. Full betaR+betaM sun/view extinction,
four sun samples and exact constant-source segment integral, no added pass.
Actual12case analytic-slab WebGPU and native Vulkan/DX12 controls pass. This
is NOT SI/all-media calibration, RGB-transmission composition, image-quality
or FPS acceptance; cloud gains/character calibration remain separate.

Primary atmosphere readiness: docs/world-base-atmosphere-2026-10-26.md. It is
part of world base, NOT gated on glass/specular/glossy completion. Base reads
direct litColor; reflected chain reads fxTemp, exactly one atmospheric segment
before optics. Actual browser + shared Vulkan controls pass; haze is still
excessive in that older release. The relative energy convention is corrected
by the newer solar reference above; do not redo the oldgain diagnosis.

Native Path now exposed: docs/native-path-settings-2026-10-26.md. Actual DX12
indirect7.815s compile/6.37..6.44ms group, severe noise and no late-raster actor
GI. Host wiring works, production-quality indirect does NOT. Keep opt-in/Ray
default; improve shared reuse/filtering/cost rather than globally enabling it.

Native actor sunlight/interior diagnosis:
docs/native-character-sun-visibility-2026-10-26.md. Host must include current
scene blockers, not only body eclipse. Default Ray/AmbientOff has no diffuse
sky transport; unused five-ray sky helper is not an assembly omission. Existing
four-ray Path indirect is opt-in, not free GI; native solver settings wiring open.

Line shadow control/cost: docs/line-shadow-controls-and-cost-2026-10-26.md.
Analytic local-light visibility must honor BOTH allowShadows and global flags0.y;
skip box/mesh queries only after exact-zero accumulated visibility.13actual WGSL
GPU control cases + two detected mutations pass Vulkan/DX12; actual window toggle
checked. The live actor path is still FIVE point samples, not analytic coverage.
Full-mesh continuous prototype remains unwired (23..59ms/4096points). Ordered
BVH traversal regressed all three poses and was removed; do not re-enable it.

Actual Lake transmission: docs/native-lake-transmission-gate-2026-10-26.md.
Near-normal object-through-water and underwater-to-air pass production WorldWater
on DX12/Vulkan; primary water transmission survives reflections OFF. Known primary
status collapse/secondary bounded exhaustion remain, not newly proved image causes.

Dense dry dispatch candidate: docs/glass-dense-dispatch-2026-10-26.md. Dry has
one leaf per parent: old Z12 owners0/4/8 map bijectively to Z3 owners0/1/2.
Keep generated entry guards and shared descriptor getter synchronized across
web/native; full/wet remains Z12. Vulkan full-oracle/tile/poison checks pass;
browser B/A/B Glass39.71/41.48/39.85ms and native local/solar reductions/image
checked. Not whole-game FPS acceptance. Do not conflate75% fewer
lighting invocation layers with75% less whole-frame GPU time.

Sky/solar candidate: docs/glass-sky-stage-candidate-2026-10-26.md. Explicit
diagnostic splitGlassSkyStage API separates miss radiance into existing leaf.color;
same ABI, once-only Beer and ownership. Dry Vulkan staged oracle+real pipeline
creation pass; full/wet runtime and ordinary FPS/startup still OPEN. Normal
published graph remains FIVE stages; explicit dry-only host wiring exists but
measured +7.8% frame-group regression rejects default six-stage promotion.

Dry Glass dedup: docs/glass-hit-dedup-2026-10-26.md. Single leaf.hit replaces
identical parent.resolved;1104B pixel/192B parent, full/wet3024B unchanged.
Preserve miss resolve/pathDist/skipAtm/Beer-then-atmosphere/all legs. Actual
Vulkan bit-exact oracle/poison/omission/tile checks and B/A/B native timings pass;
Glass11.64->12.67->11.78ms, not whole-frame/browser/M4/XR FPS acceptance.

Orbital rib glow: docs/orbital-rib-filter-2026-10-26.md. Normalized periodic
Gaussian (3spatial/5Fourier/DC limit), camera-local arc gradient and signed
surface Jacobian. Actual Vulkan/defaultDX1267456channels plus eight energy
sweeps each; fixed-view reverse images. This is authored GLOW, not rectangular
rib geometry coverage/occlusion or propagated secondary-ray differentials.

Water-free Glass: docs/glass-dry-compact-2026-10-25.md. Explicit primaryWater=false
only,1392B vs3024B, same3optical legs/five stages/Z12; full/default unchanged.
Canonical resolve setup is source-derived; keep Beer/atmosphere order and indexed
Compose. Vulkan168channels exact with reused/poison controls, native Glass
19.58->12.62->19.51ms reverse control. Not water-scene/M4/all-backend acceptance.

Rejected Expand candidates: docs/native-scene-layering-2026-10-25.md. Direct
parent SSBO writes regressed10.5ms; base-copy removal and prepared-miss reuse
did not establish a useful overall win. All reverted; retain f22d9b08 Compose.
Next evaluate explicit water-free compact ABI with numeric/GPU guards, not another
assumed benefit from removing copies or dropping optical contributions.

Indexed Glass compose: docs/glass-storage-composition-2026-10-25.md. Derive
storage-index helpers from the by-value algebra; avoid dynamic local3024B tree
copies, preserve all legs/weights/atmosphere/water order. Actual Vulkan256cases
bit-exact1024channels, omitted-leg controls, ordinary A/B/A compose27->1.87->28ms.
Shared browser startup checked, not a web FPS/cold-compile or full-optics win.

Orbit attribution: docs/native-frame-profile-2026-10-25.md. Actual native Glass
owner35..44ms dominates640x400 Orbit. Distant-rib Gaussian also creates energy
when widening0.54->14m with constant peak; missing grazing Jacobian/capped width
need periodic normalized filtering and numeric GPU gates. Source review is not
an accepted shader fix or proof that this marking causes the Glass time.

Native atmosphere units: docs/native-atmosphere-units-2026-10-25.md. Packed
atmosphereColor.x is a dimensionless body-thickness multiplier, not meters.
Native100000->1 restores real shared scattering; Vulkan surface/limb and ordinary
window pass. DX12 surface passes but limb outputs zero: explicit unresolved gate.

Native scene absence profiles: docs/native-scene-profiles-2026-10-25.md. The same
browser builders, not reduced light math. Explicit world/water/line topology;
sun/headlamp retained. Actual separate generic-trace/unsplit-Direct oracle checks
all three profiles on Vulkan/DXC. Do not use lamp-free profiles with any lamps.

Glossy center/offset queries separated from water continuation:
docs/glossy-expansion-split-2026-10-25.md. Preserve center-first blur/ray selection,
all six possible samples, Fresnel/Beer and same5344B ABI. Z5 offsets own i=z+1;
Z6 expansion owns only its stored-Hit sample. GPU424288 semantic words exact0,
poison/reuse/ownership and three omission controls; stub external geometry scope.

Lamp-free specialization: docs/scene-light-native-stages-2026-10-25.md.
Explicit lineLighting=false replaces only the zero-count line contribution;
never infer absence from brightness/distance/video settings. Keep headlamp/sun
and every other retained helper exact. Late lamp topology requires recreation.
Observed local-phase compiler savings are not FPS or controlled cold-cache wins.

BVH slab optimization: docs/character-bvh-vector-slabs-2026-10-25.md.
Vector direct division preserves mesh queries/sample counts; measured same-host
Lab Direct5.77->5.18->5.77ms. Early-loop break regressed; exact-zero visibility
skip did not help this view. Do not ship source-level guesses without A/B.

Water-free Specular compact path: docs/specular-compact-2026-10-25.md.
Explicit primaryWater=false only,384B record vs1024B; same five stages and
canonical shade/mix/two Beer sites. Single opaque leaf owns color at Z0; never
read poisoned water controls or change the default/water graph. Numeric GPU
comparison and reverse controls are required, not source-size/FPS assumptions.

No-water Direct compact variant: docs/direct-compact-scratch-2026-10-25.md.
Canonical shade bodies unchanged, sky/ring guarded, primary attenuation once.
16B scratch vs816B only for immutable water-free capability; water graph intact.
Actual numeric GPU exact0 and fixed Lab A/B/A2~3ms GPU reduction, not100FPS.

Direct canonical visibility/color split:
docs/direct-solar-visibility-2026-10-25.md. Same816B ABI/full shadow policy and
per-pixel loop; depth1, four leaf slots. Scalar byte140 separates traversal from
solar color. Actual GPU reference exact with two omission controls; ordinary
startup/image/errors checked. Compiler1.7s visibility/10.9s color still too slow.

Canonical local/solar split: docs/split-lighting-stages-2026-10-25.md. Glass and
specular derive both phases from shadeInternal, preserve accumulation order and
apply opaque Beer only after solar. GPU60cases/348RGB words exact; ordinary
scene compiled/errors[].20-26s phases still too slow; see newer Direct evidence.

Glass/specular leaf-dispatch candidate: docs/leaf-lighting-dispatch-2026-10-25.md.
12/4 disjoint color owners verified on actual GPU with missing-lane controls;
same ABI/math. Compiler still82/77s: NOT a proven startup/FPS optimization.
Next split shadeInternal local-shadow versus solar/cloud work, not more lanes.

Water-free direct preparation: docs/pro-compile-admission-and-water-2026-10-25.md.
primaryWater=false removes only unreachable water expansion; true/default stages
and816B ABI are unchanged. Orbital glass does not imply water. Actual browser
variant rendered, but source-size reduction is not a matched compiler/FPS win.

Headlamp lens domain: docs/headlamp-domain-guard.md. Normalized float32 vectors
can dot above1; clamp edgeT[0,1] before fractionalpow, without changing profile
or thresholds. Standalone source/CPU guard plus actual Vulkan/DX12 development
evidence; not full radiometric, compiler-speed or platform acceptance.

Do not cull line irradiance before emission multiplication: tiny geometric
weights can produce visible HDR radiance and hard iso-irradiance ovals after
source calibration. Keep the weak tail continuous in ray and raster paths.
Regression/actual GPU evidence: docs/line-light-radiometry.md, Hard Oval section.

Line radiometry: docs/line-light-radiometry.md. Packed line emission is source
radiance; diffuse response includes projected2r/Lambert1pi and a one-lamp bound.
Lab migrated source brightness preserves old far-field illumination; raster
proxy must convert units too. Current model remains finite-line approximation,
not exact cylinder solid angle. Thin-fixture AA remains a separate open issue.

Glass inactive preload: docs/glass-preload-guard-2026-10-10.md. Same exact
<0.5 marker guard now precedes aggregate reads; complete528-byte base stores
and active entry bodies unchanged. Full914/Naga4, paired diagnostic GPU10.94
->9.57ms/expand1.51->0.13,781200RGB exact/errors empty/source review passed.
Clean ordinary/underwater/active-glass local gates passed; not M4/native/full
optics/public acceptance. Marker-only
stores remain unimplemented and require separate poison/reuse GPU controls.

Direct prepare ownership: docs/direct-prepare-owned-stores-2026-10-10.md.
Release50c37194 writes base always, full water parent, ordinary rayCount+leaf0.
Ordinary rayCount is required by eager select conversion; unused parent fields
may remain poisoned only behind existing mode guards. Same816B ABI/physical
math/sample counts.216Vulkan tiled cases and three omission controls verified;
corrected seeded same-tab GPU11.27->10.88ms/prepare3.01->2.62,102910sampled RGB
exact. Ordinary Lake front/above/lower/full groups checked, not all-scene/M4/
native/100Hz acceptance. Earlier unseeded Lake comparisons are not A/B evidence.
Public HTTPS/build identity is verified; actual public startup remains pending.

Specular sparse color writes: docs/specular-color-store-2026-10-10.md. Guard
before parent access, preserve expand geometry/1024B ABI and tiled ordering.
Actual247Vulkan cases/21tiles and negative control. Seeded browser A/B: group
4.78->2.75ms, GPU17.76->15.73ms,30340sampled RGB pixels exact/errors[]. Local
1280x720/pixelScale2 only, not all-scene/M4/native or full-frame bit equivalence.
Earlier unseeded lab timings were confounded by random spheres, including
glass/direct runs. Never infer controlled percentages or M4 parity from them.

Direct color stores: docs/direct-color-store-2026-10-10.md. Lighting
owns only used leaf colors; that historical release still wrote the complete
prepare record. New prepare ownership is described above.
Same shader, weights and mode/count bounds. Actual216Vulkan cases/18tiles and
executed negative control pass; matched lab GPU20.64->17.89-17.96ms, unchanged
image/settings/errors[]. Local RTX only, not M4/native/all-scene acceptance.

Glass scratch optimization: docs/glass-base-store-2026-10-10.md. Prepare
owns base only; expand fully overwrites consumed parents before lighting and
compose. Keep per-tile stage ordering/guards and test poisoned scratch reuse.
Actual Vulkan370cases/24tiles and negative control verified; local lab GPU
24.31->20.64ms. Not M4, native staged parity or full-scene water acceptance.

Paths are relative to the Air repository. Start with
`shaders/webgpu/ray-pass-manifest.js` to find the active monolithic/pro passes.
Feature/evidence routing: `skills/feature-map.md`.

## Trace The Whole Path

- Geometry: `ray-intersections.js`, `ray-scene.js`, `ray-character.js` under
  `shaders/webgpu/`.
- Lighting: `ray-shadow-local.js`, `ray-shadow-directional.js`,
  `ray-line-lights.js`, `ray-line-light-shading.js`, `ray-shading.js`.
- Pass outputs: `ray-pro-gbuffer.js`, effect entry chunks, and `ray-indirect-entry.js`.
- Raster character and projected shadows: `rhi/character-pass.js`.
- Light selection/packing: `env/browser/app.js`, `rhi/webgpu-scene-buffers.js`.

Identify which implementation produced the pixel before adjusting constants.
Ray-character capsule shadows and raster mesh-projection shadows are distinct
paths. Fixing one does not prove the other works.

## Shadow Contract

1. Establish receiver, occluder, emitter geometry, coordinate space, and ray
   interval. Local-light blockers must lie between receiver and sampled light;
   infinite directional-light tests are not interchangeable.
2. Preserve the posed mesh silhouette when the user requests a real character
   shadow. A capsule, cylinder, static bind pose, or painted blob is not an
   acceptable silent substitute. Keep collision proxies separate.
3. Treat point, finite sphere/disk, and line emitters separately. Partial emitter
   visibility must not be replaced by a hard center-ray rejection. Increasing
   emitter size should change penumbra, not arbitrarily erase the silhouette.
4. Block only the affected light contribution, not unrelated lights or ambient.
   Test two independently switchable lights and overlapping shadows.
5. Use accelerated mesh visibility or another justified mesh-accurate technique.
   Do not add a full triangle loop to every pixel/light/sample without a measured
   cost estimate. A planar projected shadow is limited to that receiver plane.

All-light finite-emitter posed-mesh shadows remain unaccepted. Dense edge/flat
bin trials were too expensive; an edge hierarchy also failed reference agreement.
Read shadow sections of `docs/aa-resolve-review-notes.md` before another prototype.
Keep mesh correctness and GPU/CPU upload cost gates independent.

## Reflection And Glass Contract

Track normal orientation, entry/exit medium, IOR, Fresnel, absorption distance,
and total internal reflection. Distinguish a solid dielectric from a hollow
glass tube with two boundaries. Avoid tint/opacity constants that compensate
for invalid intersections or missing exit surfaces. Check from both sides.

Texture LOD follows UV gradients and transported footprint, not secondary
segment distance alone. Reflection preserves incoming footprint; refraction and
curvature require their own differential treatment. Read
`docs/mip-runtime-review-2026-10-01.md`; accepted footprint math does not establish
integrated mip upload/sampling or full secondary-ray acceptance.

## Ray Versus Path Rendering

Inspect actual bounce loops, sampling PDFs, throughput, emitter sampling, and
history. The baseline `pathIndirect` is a small one-bounce approximation gated
off when line lights exist, not a general path tracer. Do not equate a UI label
with implementation. For a requested physical integrator, define sampling and
energy accounting first, then use a fixed-seed high-sample reference.

## Required Evidence

Use the relevant subset: one/two lights; blocker beyond a local light; small
blocker against a large emitter; animated limbs; floor and raised receiver;
glass inside/outside; monolithic/pro comparison. Record reference images and
frame times with identical settings. Compilation alone cannot validate shadows.
